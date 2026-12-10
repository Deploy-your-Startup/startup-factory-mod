import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeSetArgs } from 'claude-code'

import type { Board, Cluster, Project, Site } from '../types'
import { makeColors } from './make-colors.js'
import { readRunBoard, renderRunPanel, startRunPolling, toggleRuns } from './runs'
import { FACTORY_SCENE, SCENE, SCENE_ALT } from './scene'

const PANE = 'startup-factory'
const TITLE = 'Startup Factory'
const GIT_EVERY_MS = 2 * 60 * 1000

const EMPTY: Board = { root: null, projects: [], refreshedAt: null, isBusy: false }
const board = atom({ plugin: 'startup-factory', key: 'board' } as const, EMPTY)

// The factory look: brushed steel with safety orange, over the factory floor
// that hooks/scene.ts draws.
// Day is the drafting table, night is the shop floor after hours.
const { theme: FACTORY_COLORS, problems: FACTORY_PROBLEMS } = makeColors({
  label: 'Startup Factory',
  roles: { accent: '#e8590c', danger: '#c92a2a', success: '#2b8a3e', warning: '#d49a00', pro: '#5f6fd6' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#e3e7eb',
        'surface-1': '#eceff2',
        'surface-2': '#f5f7f9',
        'text-primary': '#1a2129',
        'text-secondary': '#3d4852',
        'text-muted': '#55616d',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#14181d',
        'surface-1': '#1a2026',
        'surface-2': '#20272e',
        'surface-3': '#252d35',
        'text-primary': '#e8edf2',
        'text-secondary': '#c2cbd4',
        'text-muted': '#9ba7b3',
      },
    },
  },
})

const FACTORY_LOOK: ThemeSetArgs = {
  colors: FACTORY_COLORS,
  // Panels stay frosted enough to read on; the works show between them.
  backdrop: { scene: SCENE, glass: { blur: 10, opacity: 0.82 } },
}

// Background work outlives the hook that started it (a reload, a session's
// end): a refusal then is nobody's to handle.
function quietly(work: Promise<unknown>): void {
  void work.catch(() => undefined)
}

async function paint($: EngineInterface): Promise<void> {
  try {
    await $.theme.set(FACTORY_LOOK)
  } catch {
    // No $.theme on this engine: keep the app's own look.
  }
}

type Entry = Record<string, string>

// projects.yaml is flat enough that a line reader covers it: two top-level
// lists (`projects:`, `tooling:`) of `- name: ...` items with scalar fields.
function parseRegistry(text: string): { projects: Entry[]; tooling: Entry[] } {
  const lists: { projects: Entry[]; tooling: Entry[] } = { projects: [], tooling: [] }
  let list: Entry[] | null = null
  let item: Entry | null = null
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const top = /^(\w[\w-]*):\s*$/.exec(line)
    if (top) {
      list = top[1] === 'projects' ? lists.projects : top[1] === 'tooling' ? lists.tooling : null
      item = null
      continue
    }
    const field = /^\s*(-\s+)?([\w-]+):\s*(.*)$/.exec(line)
    if (!field || !list) continue
    if (field[1]) {
      item = {}
      list.push(item)
    }
    if (item) item[field[2]!] = field[3]!.trim().replace(/^["']|["']$/g, '')
  }
  return lists
}

function githubUrl(repo: string | undefined): string | undefined {
  const match = /github\.com[:/](.+?)(\.git)?$/.exec(repo ?? '')
  return match ? `https://github.com/${match[1]}` : undefined
}

function projectPath(root: string, project: Project): string {
  return `${root}/projects/${project.kind === 'startup' ? 'startups' : 'tooling'}/${project.name}`
}

async function readGit($: EngineInterface, root: string, project: Project): Promise<Project> {
  const path = projectPath(root, project)
  if (!(await $.fs.exists(`${path}/.git`))) return { ...project, isCloned: false }

  const [status, log] = await Promise.all([
    $.process.run(['git', '-C', path, 'status', '--porcelain=v2', '--branch'], { timeoutMs: 10_000 }),
    $.process.run(['git', '-C', path, 'log', '-1', '--format=%ct%x09%s'], { timeoutMs: 10_000 }),
  ])
  let branch: string | undefined
  let ahead = 0
  let behind = 0
  let dirty = 0
  for (const line of status.stdout.split('\n')) {
    if (line.startsWith('# branch.head ')) branch = line.slice('# branch.head '.length)
    else if (line.startsWith('# branch.ab ')) {
      const [, a, b] = /\+(\d+) -(\d+)/.exec(line) ?? []
      ahead = Number(a ?? 0)
      behind = Number(b ?? 0)
    } else if (line !== '' && !line.startsWith('#')) dirty += 1
  }
  const [stamp, subject] = log.stdout.trim().split('\t')

  return {
    ...project,
    isCloned: true,
    branch,
    ahead,
    behind,
    dirty,
    lastCommitAt: stamp ? Number(stamp) * 1000 : undefined,
    lastCommit: subject || undefined,
  }
}

async function readCluster($: EngineInterface, context: string): Promise<Cluster> {
  try {
    const run = await $.process.run(
      ['kubectl', '--context', context, 'get', 'pods', '-o', 'json'],
      { timeoutMs: 20_000 },
    )
    if (run.exitCode !== 0) {
      const message = run.stderr.trim().split('\n')[0] ?? `exit ${run.exitCode}`
      return { state: 'error', message: message.slice(0, 120) }
    }
    const result = JSON.parse(run.stdout) as { items: Array<{
      metadata?: { deletionTimestamp?: string }
      status?: { phase?: string; conditions?: Array<{ type: string; status: string }> }
    }> }
    const pods = result.items.filter(pod => !pod.metadata?.deletionTimestamp)
    const running = pods.filter(pod => pod.status?.phase === 'Succeeded' ||
      (pod.status?.phase === 'Running' &&
        pod.status.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True'))).length
    return { state: 'ok', running, total: pods.length }
  } catch (error) {
    return { state: 'error', message: String(error).slice(0, 120) }
  }
}

async function readSite($: EngineInterface, url: string): Promise<Site> {
  const startedAt = await $.clock.now()
  try {
    const response = await $.http.fetch(url, { method: 'GET' })
    return { state: 'ok', status: response.status, ms: (await $.clock.now()) - startedAt }
  } catch (error) {
    return { state: 'error', message: String(error).slice(0, 120) }
  }
}

function siteUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  return /^https?:\/\//.test(raw) ? raw : `https://${raw}`
}

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

// A session often starts inside one of the factory's repositories
// (projects/tooling/<name>), so the registry is looked for upward too.
const ROOT_DEPTH = 4

async function findRoot($: EngineInterface): Promise<string | null> {
  const seen = new Set<string>()
  for (const start of [await $.session.root(), await $.session.cwd()]) {
    let dir = start.replace(/\/+$/, '')
    for (let depth = 0; depth <= ROOT_DEPTH && dir !== '' && !seen.has(dir); depth += 1) {
      seen.add(dir)
      if (await $.fs.exists(`${dir}/projects.yaml`)) return dir
      dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/')))
    }
  }
  return null
}

async function refresh($: EngineInterface): Promise<void> {
  const current = await read($, board)
  if (current.isBusy) return
  await update($, board, b => ({ ...b, isBusy: true }))

  try {
    const root = await findRoot($)
    if (root === null) {
      await update($, board, b => ({ ...b, root: null, error: 'No projects.yaml found in this workspace.' }))
      return
    }
    const registry = parseRegistry(await $.fs.read(`${root}/projects.yaml`))
    const previous = new Map(current.projects.map(p => [p.name, p]))
    const toProject = (kind: Project['kind']) => (entry: Entry): Project => ({
      name: entry.name ?? '?',
      kind,
      description: entry.description,
      repo: githubUrl(entry.repo),
      isDeployed: entry.deployed === 'true',
      context: entry.kubectl_context,
      url: siteUrl(entry.url),
      isCloned: false,
      cluster: previous.get(entry.name ?? '')?.cluster ?? { state: 'unknown' },
      site: previous.get(entry.name ?? '')?.site ?? { state: 'unknown' },
    })
    const listed = [
      ...registry.projects.map(toProject('startup')),
      ...registry.tooling.map(toProject('tooling')),
    ]
    const projects = await Promise.all(
      listed.map(p => readGit($, root, p).catch(() => p)),
    )
    const now = await $.clock.now()
    await update($, board, b => ({ ...b, root, projects, refreshedAt: now, error: undefined }))
    await showStatus($)
  } finally {
    await update($, board, b => ({ ...b, isBusy: false }))
  }
}

async function runChecks($: EngineInterface): Promise<void> {
  const { projects } = await read($, board)
  const patch = (name: string, change: Partial<Project>) =>
    update($, board, b => ({
      ...b,
      projects: b.projects.map(p => (p.name === name ? { ...p, ...change } : p)),
    }))
  const clusters = projects
    .filter(p => p.isDeployed && p.context)
    .map(async p => {
      await patch(p.name, { cluster: { state: 'checking' } })
      await patch(p.name, { cluster: await readCluster($, p.context!) })
    })
  const sites = projects
    .filter(p => p.url)
    .map(async p => {
      await patch(p.name, { site: { state: 'checking' } })
      await patch(p.name, { site: await readSite($, p.url!) })
    })
  await Promise.all([...clusters, ...sites])
  await showStatus($)
}

async function showStatus($: EngineInterface): Promise<void> {
  const { projects } = await read($, board)
  const startups = projects.filter(p => p.kind === 'startup')
  const live = startups.filter(isLive).length
  const broken = projects.filter(p => health(p) === 'bad').length
  const dirty = projects.filter(p => (p.dirty ?? 0) > 0).length
  const parts = [`🏭 ${live}/${startups.length} live`]
  if (dirty > 0) parts.push(`${dirty} dirty`)
  if (broken > 0) parts.push(`⚠ ${broken} down`)
  $.ui.status(parts.join(' · '))
}

function ago(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`
  return `${Math.round(days / 30)} mo ago`
}

function bar(running: number, total: number, cells = 8): string {
  if (total === 0) return '▱'.repeat(cells)
  const filled = Math.round((running / total) * cells)
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled)
}

type Health = 'ok' | 'warn' | 'bad' | 'idle'

function isLive(p: Project): boolean {
  return p.isDeployed || p.url !== undefined
}

function health(p: Project): Health {
  if (p.cluster.state === 'error' || p.site.state === 'error') return 'bad'
  if (p.site.state === 'ok' && p.site.status >= 500) return 'bad'
  if (p.cluster.state === 'ok' && (p.cluster.total === 0 || p.cluster.running < p.cluster.total)) return 'warn'
  if (p.site.state === 'ok' && p.site.status >= 400) return 'warn'
  if ((p.behind ?? 0) > 0) return 'warn'
  if (isLive(p)) return 'ok'
  return 'idle'
}

const HEALTH_COLOR = { ok: 'success', warn: 'warning', bad: 'error', idle: 'subtle' } as const
const HEALTH_RANK = { bad: 0, warn: 1, ok: 2, idle: 3 } as const

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'factory',
      description: 'Open the startup factory dashboard (startups and Sprowi runs)',
    })
    const root = await findRoot($)
    if (root !== null) {
      if (options.theme !== false) {
        const unpainted = FACTORY_PROBLEMS.find(line => line.startsWith("Desktop won't paint"))
        if (unpainted !== undefined) $.ui.toast(unpainted)
        // The terminal and editors draw no look, and an engine older than
        // looks has no $.theme at all: the dashboard opens either way.
        void paint($)
      }
      void $.ui.open({ id: PANE, title: TITLE })
      quietly(refresh($).then(() => runChecks($)))
      quietly(startRunPolling($, root))
      $.clock.every(GIT_EVERY_MS, () => quietly(refresh($)))
    }
    return started
  })

  on('command.run', { command: 'factory' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    quietly(refresh($).then(() => runChecks($)))
    quietly(findRoot($).then(root => root ? startRunPolling($, root) : undefined))
    return { text: 'Startup factory dashboard opened.' }
  })

  // Claude often commits, pulls or deploys during a turn: re-read git after each.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if ((await read($, board)).root !== null) quietly(refresh($))
    return done
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.props.scene !== SCENE || (e.surface !== 'desktop' && e.surface !== 'mobile')) return next(e)
    const { Svg } = $.ui.resolve(e)
    return <Svg source={FACTORY_SCENE} alt={SCENE_ALT} isInteractive />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const b = await read($, board)
    const now = await $.clock.now()
    const width = Math.max(30, e.props.bodyColumns ?? 60)

    const name = (p: Project, bold = true) =>
      p.repo ? <Link href={p.repo}>{p.name}</Link> : <Text bold={bold}>{p.name}</Text>

    const gitLine = (p: Project) => {
      if (!p.isCloned) return <Text dimColor italic>not cloned</Text>
      return (
        <Box flexDirection="row" gap={1}>
          <Text color="suggestion">⎇ {p.branch ?? '?'}</Text>
          {(p.dirty ?? 0) > 0 && <Text color="warning">✎{p.dirty}</Text>}
          {(p.ahead ?? 0) > 0 && <Text color="claude">↑{p.ahead}</Text>}
          {(p.behind ?? 0) > 0 && <Text color="warning">↓{p.behind}</Text>}
          {!p.dirty && !p.ahead && !p.behind && <Text color="success">✓</Text>}
          {p.lastCommitAt !== undefined && <Text dimColor>· {ago(now - p.lastCommitAt)}</Text>}
        </Box>
      )
    }

    const pods = (p: Project) => {
      const c = p.cluster
      if (c.state === 'ok') {
        const color = c.running === c.total ? 'success' : 'warning'
        return (
          <Text color={color}>
            {bar(c.running, c.total)} {c.running}/{c.total}
          </Text>
        )
      }
      if (c.state === 'checking') return <Text color="claude">◌ checking cluster…</Text>
      if (c.state === 'error') return <Text color="error">✗ cluster unreachable</Text>
      return <Text dimColor>☸ {p.context}</Text>
    }

    const site = (p: Project) => {
      if (!p.url) return null
      const s = p.site
      const status =
        s.state === 'ok' ? (
          <Text color={s.status >= 500 ? 'error' : s.status >= 400 ? 'warning' : 'success'}>
            {s.status} · {Math.round(s.ms)} ms
          </Text>
        )
        : s.state === 'checking' ? <Text color="claude">◌</Text>
        : s.state === 'error' ? <Text color="error">offline</Text>
        : null
      return (
        <Box flexDirection="row" gap={1}>
          <Text>🌐</Text>
          <Link href={p.url}>{hostOf(p.url)}</Link>
          {status}
        </Box>
      )
    }

    const card = (p: Project) => {
      const state = health(p)
      return (
        <Box
          key={p.name}
          flexDirection="column"
          borderStyle="round"
          borderColor={HEALTH_COLOR[state]}
          paddingX={1}
          marginBottom={1}
        >
          <Box flexDirection="row" justifyContent="space-between">
            <Box flexDirection="row" gap={1}>
              <Text color={HEALTH_COLOR[state]}>●</Text>
              {name(p)}
            </Box>
            <Text backgroundColor={HEALTH_COLOR[state]} color="inverseText" bold>
              {state === 'bad' ? ' DOWN ' : state === 'warn' ? ' CHECK ' : ' LIVE '}
            </Text>
          </Box>
          {site(p)}
          {p.context && pods(p)}
          {gitLine(p)}
          {p.lastCommit && (
            <Text dimColor wrap="truncate-end">
              “{p.lastCommit}”
            </Text>
          )}
          {p.site.state === 'error' && (
            <Text color="error" dimColor wrap="truncate-end">
              {p.site.message}
            </Text>
          )}
          {p.cluster.state === 'error' && (
            <Text color="error" dimColor wrap="truncate-end">
              {p.cluster.message}
            </Text>
          )}
        </Box>
      )
    }

    const line = (p: Project) => (
      <Box key={p.name} flexDirection="column" marginBottom={0}>
        <Box flexDirection="row" gap={1}>
          <Text color={p.isCloned ? 'subtle' : 'inactive'}>○</Text>
          {name(p, false)}
        </Box>
        <Box paddingLeft={2}>{gitLine(p)}</Box>
      </Box>
    )

    const heading = (icon: string, label: string, count?: string) => (
      <Box flexDirection="row" gap={1} marginTop={1} marginBottom={1}>
        <Text>{icon}</Text>
        <Text bold color="claude">
          {label.toUpperCase()}
        </Text>
        {count && <Text dimColor>{count}</Text>}
        <Text dimColor wrap="truncate-end">
          {'─'.repeat(width)}
        </Text>
      </Box>
    )

    const tile = (key: string, value: number, label: string, color: string) => (
      <Box
        key={key}
        flexDirection="column"
        alignItems="center"
        borderStyle="round"
        borderColor={value > 0 ? color : 'subtle'}
        flexGrow={1}
        paddingX={1}
      >
        <Text bold color={value > 0 ? color : 'subtle'}>
          {String(value)}
        </Text>
        <Text dimColor>{label}</Text>
      </Box>
    )

    const startups = b.projects.filter(p => p.kind === 'startup')
    const live = startups
      .filter(isLive)
      .sort((x, y) => HEALTH_RANK[health(x)] - HEALTH_RANK[health(y)])
    const building = startups.filter(p => !isLive(p))
    const tooling = b.projects.filter(p => p.kind === 'tooling')
    const dirty = b.projects.filter(p => (p.dirty ?? 0) > 0).length
    const down = b.projects.filter(p => health(p) === 'bad').length
    const issues = down + b.projects.filter(p => health(p) === 'warn').length

    // Minimized on the desktop app: the numbers alone, no controls.
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" paddingX={1}>
          <Text bold color="claude">
            🏭 {live.length}/{startups.length} live
          </Text>
          <Box flexDirection="row" gap={1}>
            {down > 0 && <Text color="error">⚠ {down} down</Text>}
            {issues - down > 0 && <Text color="warning">{issues - down} to check</Text>}
            {dirty > 0 && <Text color="warning">✎ {dirty} dirty</Text>}
            {issues === 0 && dirty === 0 && <Text color="success">✓ all clear</Text>}
          </Box>
        </Box>
      )
    }

    const runBoard = await readRunBoard($)
    const runPanel = runBoard.isOpen ? await renderRunPanel($, e, runBoard, width) : null

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" marginBottom={1}>
          <Text bold color="claude">
            🏭 STARTUP FACTORY
          </Text>
          <Text dimColor>
            {b.isBusy ? '◌ loading…' : b.refreshedAt !== null ? `↻ ${ago(now - b.refreshedAt)}` : ''}
          </Text>
        </Box>

        <Box flexDirection="row" gap={1} flexWrap="wrap" marginBottom={1}>
          <Button
            key="sprowi-runs"
            label={runBoard.isOpen ? '← Portfolio' : 'Sprowi runs'}
            onPress={async () => toggleRuns($, b.root ?? runBoard.root ?? await findRoot($))}
          />
          {!runBoard.isOpen && runBoard.runs[0] && (
            <Text dimColor wrap="truncate-end">
              {runBoard.runs[0].project} · {runBoard.runs[0].status}
            </Text>
          )}
        </Box>

        {runPanel}
        {!runBoard.isOpen && <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            {tile('t-live', live.length, 'live', 'success')}
            {tile('t-build', building.length, 'building', 'suggestion')}
            {tile('t-dirty', dirty, 'dirty', 'warning')}
            {tile('t-issues', issues, 'issues', 'error')}
          </Box>

          <Box flexDirection="row" gap={1} marginTop={1}>
            <Button key="refresh" label="↻ Refresh" onPress={() => void refresh($)} />
            <Button key="clusters" label="⚡ Checks" onPress={() => void runChecks($)} />
          </Box>

          {b.error && <Text color="error">{b.error}</Text>}
          {b.projects.length === 0 && !b.error && <Text dimColor>Reading registry…</Text>}

          {live.length > 0 && heading('🚀', 'Live', `${live.length}/${startups.length}`)}
          {live.map(card)}
          {building.length > 0 && heading('🧪', 'Building', String(building.length))}
          {building.map(line)}
          {tooling.length > 0 && heading('🛠', 'Tooling', String(tooling.length))}
          {tooling.map(line)}
        </Box>}
      </Box>
    )
  })
}
