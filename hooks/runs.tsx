import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, ImageProps, ImageSource, RenderInput } from 'claude-code'

import type { RunArtifact, RunBoard, RunStage, SprowiRun } from '../types'

const POLL_MS = 5_000
const MAX_RUNS = 30
const RUNS_IN_PICKER = 5
const REPORT_FILE = 'report.html'
const LEGACY_REPORT_FILE = 'factory-bericht.html'
const MAX_INLINE_PNG_BYTES = 1024 * 1024
const EMPTY: RunBoard = {
  root: null,
  pollingRoot: null,
  isLoading: false,
  runs: [],
  isOpen: false,
  selectedRun: null,
  selectedStage: null,
}
const runBoard = atom({ plugin: 'startup-factory', key: 'runs' } as const, EMPTY)

type LocalFile = { path: string; updatedAt: number; size: number }
type LocalFiles = Map<string, LocalFile>

function isSegment(text: unknown): text is string {
  return typeof text === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(text)
}

function isRelativePath(path: unknown): path is string {
  return typeof path === 'string' && path.split('/').every(part =>
    part.length > 0 && part !== '.' && part !== '..' && !/[\\\u0000-\u001f\u007f]/.test(part))
}

function readRuns(stdout: string): SprowiRun[] {
  const result = JSON.parse(stdout) as { schemaVersion: number; runs: SprowiRun[] }
  if (result?.schemaVersion !== 1 || !Array.isArray(result.runs)) throw new Error('Unsupported runs response')
  return result.runs.slice(0, MAX_RUNS).filter(run =>
    isSegment(run?.id) && isSegment(run.project) && typeof run.status === 'string' &&
    typeof run.directory === 'string' && run.directory.endsWith('/' + run.project + '/' + run.id) &&
    Array.isArray(run.stages) && Array.isArray(run.artifacts)).map(run => ({
      ...run,
      stages: run.stages.filter(stage =>
        stage != null && typeof stage.id === 'string' && typeof stage.label === 'string' &&
        typeof stage.status === 'string' && Array.isArray(stage.inputs) && Array.isArray(stage.outputs) &&
        [...stage.inputs, ...stage.outputs].every(id => typeof id === 'string')),
      artifacts: run.artifacts.filter(artifact =>
        artifact != null && typeof artifact.id === 'string' && typeof artifact.label === 'string'),
    }))
}

export function readRunBoard($: EngineInterface): Promise<RunBoard> {
  return read($, runBoard)
}

export async function refreshRuns($: EngineInterface, root: string): Promise<void> {
  let shouldLoad = false
  await update($, runBoard, state => {
    shouldLoad = state.root !== root || !state.isLoading
    if (!shouldLoad) return state
    const next = state.root === root ? state : { ...EMPTY, isOpen: state.isOpen, pollingRoot: state.pollingRoot }
    return { ...next, root, isLoading: true }
  })
  if (!shouldLoad) return

  try {
    const cli = root + '/sprowi/cli.mjs'
    if (!(await $.fs.exists(cli))) throw new Error('Sprowi CLI unavailable')
    const result = await $.process.run(['node', cli, 'runs', '--json'], { cwd: root, timeoutMs: 4_000 })
    if (result.exitCode !== 0 || result.isStdoutTruncated) throw new Error('Sprowi history unavailable')
    const runs = readRuns(result.stdout)
    await update($, runBoard, state => state.root === root ?
      { ...state, runs, isLoading: false, error: undefined } : state)
  } catch {
    // Keep an already-loaded run visible if the next read is interrupted.
    await update($, runBoard, state => state.root === root ?
      { ...state, isLoading: false, error: 'Could not read the local Sprowi run history.' } : state)
  }
}

export async function startRunPolling($: EngineInterface, root: string): Promise<void> {
  let shouldSchedule = false
  await update($, runBoard, state => {
    shouldSchedule = state.pollingRoot === null
    return state.pollingRoot === root ? state : { ...state, pollingRoot: root }
  })
  if (shouldSchedule) {
    $.clock.every(POLL_MS, async () => {
      const { pollingRoot } = await readRunBoard($)
      if (pollingRoot) await refreshRuns($, pollingRoot)
    })
  }
  await refreshRuns($, root)
}

export async function toggleRuns($: EngineInterface, root: string | null): Promise<void> {
  const state = await update($, runBoard, current => ({ ...current, isOpen: !current.isOpen }))
  if (state.isOpen && root) await refreshRuns($, root)
}

function runKey(run: SprowiRun): string {
  return run.project + '/' + run.id
}

function stageKey(stage: RunStage): string {
  return String(stage.round ?? 'run') + '/' + stage.id
}

function labelFor(status: string): string {
  const labels: Record<string, string> = {
    'checks-pass': 'Checks passed',
    'verified-with-findings': 'Verified with findings',
    'success': 'Succeeded',
    'passed': 'Passed',
  }
  return (Object.hasOwn(labels, status) ? labels[status] : undefined) ??
    status.charAt(0).toUpperCase() + status.slice(1).replaceAll('-', ' ')
}

function colorFor(status: string): string {
  switch (status) {
    case 'running': return 'claude'
    case 'verified':
    case 'checks-pass':
    case 'passed':
    case 'success':
    case 'succeeded': return 'success'
    case 'failed': return 'error'
    case 'warning':
    case 'retrying':
    case 'verified-with-findings': return 'warning'
    default: return 'subtle'
  }
}

function plain(text: unknown, limit = 120): string {
  if (typeof text !== 'string') return ''
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit)
}

function timeSpan(start: string | null, end: string | null, now: number): string {
  if (!start) return ''
  const started = Date.parse(start)
  const ended = end ? Date.parse(end) : now
  if (!Number.isFinite(started) || !Number.isFinite(ended)) return ''
  const seconds = Math.max(0, Math.round((ended - started) / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? minutes + 'm ' + (seconds % 60) + 's' : seconds + 's'
}

async function resolveLocalFiles(
  $: EngineInterface,
  root: string,
  run: SprowiRun,
  paths: string[],
): Promise<LocalFiles> {
  const archive = root + '/sprowi/runs'
  const directory = archive + '/' + runKey(run)
  const [parent, scope] = await Promise.all([
    $.fs.stat(archive, { resolve: true }).catch(() => undefined),
    $.fs.stat(directory, { resolve: true }).catch(() => undefined),
  ])
  if (parent?.kind !== 'dir' || parent.isLink || !parent.realPath || scope?.kind !== 'dir' || scope.isLink ||
      scope.realPath !== parent.realPath + '/' + runKey(run) ||
      (run.directory !== scope.realPath && run.directory !== directory)) return new Map()

  const files: LocalFiles = new Map()
  await Promise.all([...new Set(paths.filter(isRelativePath))].map(async path => {
    const candidate = scope.realPath + '/' + path
    const stat = await $.fs.stat(candidate, { resolve: true }).catch(() => undefined)
    if (stat?.kind === 'file' && !stat.isLink && stat.realPath === candidate) {
      files.set(path, { path: candidate, updatedAt: stat.mtimeMs, size: stat.size })
    }
  }))
  return files
}

function localUrl(path: string, anchor?: string): string {
  return 'file://' + path.split('/').map(encodeURIComponent).join('/') +
    (anchor ? '#' + encodeURIComponent(anchor) : '')
}

async function openLocal(
  $: EngineInterface,
  root: string,
  run: SprowiRun,
  file: string,
  anchor?: string,
): Promise<void> {
  const target = (await resolveLocalFiles($, root, run, [file])).get(file)
  if (!target) {
    $.ui.toast('This run file is unavailable.')
    return
  }
  for (const command of ['open', 'xdg-open']) {
    const opened = await $.process.run([command, localUrl(target.path, anchor)], { timeoutMs: 5_000 })
      .catch(() => undefined)
    if (opened?.exitCode === 0) return
  }
  $.ui.toast('Could not open the file on this host. Use its local path.')
}

function isHttps(url: string | undefined): url is string {
  return typeof url === 'string' && /^https:\/\/[^/@?#[\]\s\\]+(?::\d+)?(?:[/?#][^\s\\]*)?$/i.test(url)
}

function stageOf(run: SprowiRun, selected: string | null): RunStage | undefined {
  return run.stages.find(stage => stageKey(stage) === selected) ??
    run.stages.findLast(stage => stage.status === 'running') ??
    run.stages.findLast(stage => stage.startedAt != null) ??
    run.stages.findLast(stage => stage.reason != null) ??
    run.stages[0]
}

function screenshotPairs(run: SprowiRun, round: number | null | undefined) {
  const screenshots = run.artifacts.filter(artifact => artifact.kind === 'screenshot' && artifact.pairId)
  const before = screenshots.filter(artifact => artifact.side === 'before' &&
    (artifact.round == null || round == null || artifact.round === round))
  const after = screenshots.filter(artifact => artifact.side === 'after' &&
    (artifact.round == null || round == null || artifact.round === round))
  const matched = new Set<string>()
  const comparisons: Array<{ before?: RunArtifact; after?: RunArtifact }> = after.map(candidate => {
    const baseline = before.find(artifact => artifact.pairId === candidate.pairId &&
      artifact.viewport?.width === candidate.viewport?.width &&
      artifact.viewport?.height === candidate.viewport?.height &&
      (artifact.round === candidate.round || (artifact.round == null && artifact.revision === run.baseCommit)))
    if (baseline) matched.add(baseline.id)
    return { before: baseline, after: candidate }
  })
  return comparisons.concat(before.filter(artifact => !matched.has(artifact.id)).map(artifact => ({ before: artifact })))
}

function pngFile(artifact: RunArtifact | undefined, files: LocalFiles): LocalFile | undefined {
  const file = artifact?.path && files.get(artifact.path)
  return file && (artifact.mime === 'image/png' || file.path.toLowerCase().endsWith('.png')) ? file : undefined
}

async function desktopPreviews(
  $: EngineInterface,
  files: LocalFiles,
  pairs: Array<{ before?: RunArtifact; after?: RunArtifact }>,
): Promise<Map<string, ImageSource>> {
  let remaining = MAX_INLINE_PNG_BYTES
  const previews = new Map<string, ImageSource>()
  for (const pair of pairs) {
    const pairFiles = [pngFile(pair.before, files), pngFile(pair.after, files)]
    const toRead = [...new Set(pairFiles.filter((file): file is LocalFile => file !== undefined && !previews.has(file.path)))]
    const bytes = toRead.reduce((sum, file) => sum + file.size, 0)
    if (bytes > remaining) continue
    remaining -= bytes
    await Promise.all(toRead.map(async file => {
      const read = await $.fs.read(file.path, { as: 'bytes' }).catch(() => undefined)
      if (read?.base64.startsWith('iVBORw0KGgo') &&
          read.base64.length <= 4 * Math.ceil(file.size / 3)) {
        previews.set(file.path, { png: read.base64 })
      }
    }))
  }
  return previews
}

export async function renderRunPanel(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  state: RunBoard,
  width: number,
) {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  const root = state.root
  const run = state.runs.find(item => runKey(item) === state.selectedRun) ?? state.runs[0]
  const error = state.error && <Text color="warning">{state.error}</Text>
  const refresh = root && <Button
    key="refresh-runs"
    label="↻ Refresh runs"
    onPress={() => void refreshRuns($, root)}
  />

  if (!run || !root) return (
    <Box flexDirection="column" gap={1}>
      <Text bold color="claude">SPROWI RUNS</Text>
      {refresh}
      {error || <Text dimColor>{state.isLoading ? 'Reading runs…' : root ? 'No Sprowi runs yet.' : 'No Factory workspace found.'}</Text>}
    </Box>
  )

  const index = state.runs.indexOf(run)
  const pickerStart = Math.max(0, Math.min(index - 2, state.runs.length - RUNS_IN_PICKER))
  const stage = stageOf(run, state.selectedStage)
  const artifacts = new Map(run.artifacts.map(artifact => [artifact.id, artifact]))
  const pairs = screenshotPairs(run, stage?.round)
  const files = await resolveLocalFiles($, root, run, [
    REPORT_FILE,
    ...run.artifacts.flatMap(artifact => artifact.path ? [artifact.path] : []),
  ])
  const legacyReport = run.artifacts.find(artifact => artifact.kind === 'report' && artifact.path === LEGACY_REPORT_FILE)
  const reportName = files.has(REPORT_FILE) ? REPORT_FILE : legacyReport?.path
  const report = reportName && files.get(reportName)
  const previews = e.surface === 'desktop' ? await desktopPreviews($, files, pairs) : new Map<string, ImageSource>()
  const canDeepLink = reportName === REPORT_FILE && report !== undefined
  const now = await $.clock.now()
  const runDuration = run.finishedAt || run.status === 'running' ? timeSpan(run.startedAt, run.finishedAt, now) : ''
  const stageDuration = stage && (stage.finishedAt || stage.status === 'running') ?
    timeSpan(stage.startedAt, stage.finishedAt, now) : ''

  const timestampLine = (startedAt: string | null, finishedAt: string | null) => {
    const started = plain(startedAt)
    const finished = plain(finishedAt)
    return started && <Text dimColor>Started {started}{finished ? ' · Finished ' + finished : ''}</Text>
  }

  const fileButton = (path: string, label: string, key: string, anchor?: string) =>
    <Button key={key} label={label} onPress={() => void openLocal($, root, run, path, anchor)} />

  const selectRun = (item: SprowiRun) => update($, runBoard, current =>
    ({ ...current, selectedRun: runKey(item), selectedStage: null }))

  const artifactLine = (id: string, context: string) => {
    const key = 'artifact:' + context + ':' + id
    const artifact = artifacts.get(id)
    if (!artifact) return <Text key={key} dimColor>{plain(id)} · unavailable</Text>
    const label = plain(artifact.label)
    if (artifact.path && files.has(artifact.path)) {
      if ((artifact.kind === 'report' && artifact.path === reportName) ||
          /\.(?:jsonl?|patch|diff|txt|log|md|png|jpe?g|webp|gif|csv)$/i.test(artifact.path)) {
        return fileButton(artifact.path, label, key)
      }
      return <Text key={key} dimColor>{label} · {plain(artifact.path)}</Text>
    }
    if (isHttps(artifact.url)) return <Link key={key} href={artifact.url}>{label}</Link>
    return <Text key={key} dimColor>{label} · unavailable</Text>
  }

  const evidenceSide = (artifact: RunArtifact | undefined, caption: string, columns: number) => {
    const file = pngFile(artifact, files)
    const source = file && (e.surface === 'terminal' ?
      { file: file.path, format: 'png' as const, generation: Math.floor(file.updatedAt) } :
      previews.get(file.path))
    const picture = source && artifact ? rasterPicture($, e, artifact, source, columns, caption) : null
    const viewport = artifact?.viewport
    return (
      <Box flexDirection="column" flexShrink={1}>
        <Text bold>{caption}{viewport ? ' · ' + viewport.width + '×' + viewport.height : ''}</Text>
        {picture}
        {artifact ? artifactLine(artifact.id, 'evidence') : <Text dimColor>No capture</Text>}
        {artifact?.revision && <Text dimColor>{plain(artifact.revision.slice(0, 12))}</Text>}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Text bold color="claude">SPROWI RUNS</Text>
        {refresh}
      </Box>
      {error}
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Text bold>Recent runs</Text>
          <Text dimColor>{index + 1} / {state.runs.length}</Text>
          {index > 0 && <Button key="previous-run" label="‹ Newer" onPress={() => void selectRun(state.runs[index - 1]!)} />}
          {index + 1 < state.runs.length && <Button key="next-run" label="Older ›" onPress={() => void selectRun(state.runs[index + 1]!)} />}
        </Box>
        {state.runs.slice(pickerStart, pickerStart + RUNS_IN_PICKER).map(item =>
          <Button
            key={'run:' + runKey(item)}
            label={(item === run ? '● ' : '○ ') + plain(item.project) + ' · ' + plain(item.task || item.kind) + ' · ' + plain(labelFor(item.status))}
            onPress={() => void selectRun(item)}
          />,
        )}
      </Box>

      <Box flexDirection="column" borderStyle="round" borderColor={colorFor(run.status)} paddingX={1}>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Text bold>{plain(run.project)} · {plain(run.task || run.kind)}</Text>
          <Text color={colorFor(run.status)}>{plain(labelFor(run.status))}</Text>
          {runDuration && <Text dimColor>{runDuration}</Text>}
        </Box>
        <Text dimColor>{plain(run.id, 180)}</Text>
        {timestampLine(run.startedAt, run.finishedAt)}
        {(run.engine || run.model || run.baseCommit) &&
          <Text dimColor>{[run.engine, run.model, run.baseCommit?.slice(0, 12)].filter(Boolean).map(value => plain(value)).join(' · ')}</Text>}
        {report && reportName && <Box flexDirection="row" gap={1} flexWrap="wrap">
          {fileButton(reportName, 'Open report', 'open-report')}
          <Button
            key="copy-report"
            label="Copy report path"
            onPress={() => void $.ui.copy({ text: report.path, surface: e.surface })}
          />
        </Box>}

        {stage ? <Box flexDirection="column">
          <Text bold>Stages</Text>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            {run.stages.map(item => (
              <Button
                key={'stage:' + stageKey(item)}
                label={(item === stage ? '● ' : '') + plain(item.label) +
                  (item.round == null ? '' : ' · R' + item.round) + ' · ' + plain(labelFor(item.status))}
                onPress={() => void update($, runBoard, current =>
                  ({ ...current, selectedRun: runKey(run), selectedStage: stageKey(item) }))}
              />
            ))}
          </Box>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Text bold>{plain(stage.label)}{stage.round == null ? '' : ' · Round ' + stage.round}</Text>
            <Text color={colorFor(stage.status)}>{plain(labelFor(stage.status))}</Text>
            {stageDuration && <Text dimColor>{stageDuration}</Text>}
            {canDeepLink && fileButton(REPORT_FILE, 'Open stage in report', 'open-stage', 'stage-' + stage.id)}
          </Box>
          {timestampLine(stage.startedAt, stage.finishedAt)}
          {stage.reason && <Text>{plain(stage.reason, 500)}</Text>}
          <Text bold>Rein</Text>
          {stage.inputs.length > 0 ? stage.inputs.map(id => artifactLine(id, 'input')) : <Text dimColor>—</Text>}
          <Text bold>Raus</Text>
          {stage.outputs.length > 0 ? stage.outputs.map(id => artifactLine(id, 'output')) : <Text dimColor>—</Text>}
        </Box> : <Box flexDirection="column">
          <Text dimColor>Stage history is unavailable for this run.</Text>
          {run.artifacts.filter(artifact => !report || artifact.path !== reportName).map(artifact => artifactLine(artifact.id, 'history'))}
        </Box>}
      </Box>

      {pairs.length > 0 && <Box flexDirection="column" gap={1}>
        <Text bold>Screenshot evidence</Text>
        {pairs.map(pair => {
          const columns = Math.min(60, width < 50 ? width - 4 : Math.floor((width - 5) / 2))
          const capture = pair.after ?? pair.before!
          const pairKey = capture.id
          return (
            <Box key={pairKey} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
              <Text bold>{plain(capture.pairId)}{capture.round == null ? '' : ' · Round ' + capture.round}</Text>
              {canDeepLink && (pair.before && pair.after ?
                fileButton(REPORT_FILE, 'Open comparison', 'open-pair:' + pairKey, 'pair-' + capture.pairId) :
                fileButton(REPORT_FILE, 'Open evidence in report', 'open-evidence:' + pairKey, 'evidence'))}
              <Box flexDirection={width < 50 ? 'column' : 'row'} gap={1}>
                {evidenceSide(pair.before, 'Before', columns)}
                {evidenceSide(pair.after, 'After', columns)}
              </Box>
            </Box>
          )
        })}
      </Box>}
    </Box>
  )
}

function rasterPicture(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  artifact: RunArtifact,
  source: ImageSource,
  columns: number,
  caption: string,
) {
  // Current Desktop draws Image bytes. On older engines, an unsupported Image
  // is dropped by the surface and the report link is still available.
  const { Image } = $.ui.resolve(e) as { Image?: ElementConstructor<ImageProps> }
  if (!Image) return null
  const ratio = artifact.viewport && artifact.viewport.width > 0 ?
    artifact.viewport.height / artifact.viewport.width : 2 / 3
  const rows = Math.max(3, Math.min(20, Math.round(columns * ratio / 2)))
  return <Image
    source={source}
    columns={columns}
    rows={rows}
    alt={caption + ' · ' + plain(artifact.label)}
  />
}

