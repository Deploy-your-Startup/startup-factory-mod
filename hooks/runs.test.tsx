import type { ElementConstructor, ImageProps } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import type { RunArtifact, RunStage, SprowiRun } from '../types'

const ROOT = '/factory workspace'
const ARCHIVE = ROOT + '/sprowi/runs'
const PANE = { component: 'Pane', requestId: 'startup-factory' } as const
const PROPS = { title: 'Startup Factory', isFocused: false, bodyColumns: 70, placement: 'dock' } as never
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQImWNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg=='
const STARTED = '2026-01-03T10:00:00.000Z'
const FINISHED = '2026-01-03T10:00:04.000Z'
const BASE = '69fe2fb69fe2fb69fe2fb'
const OUT = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
const runningStage: RunStage = {
  id: 'verify-2',
  label: 'Verify',
  round: 2,
  status: 'running',
  startedAt: STARTED,
  finishedAt: null,
  inputs: ['patch-2'],
  outputs: [],
  reason: null,
}
const retryStage: RunStage = {
  id: 'verify-1',
  label: 'Verify',
  round: 1,
  status: 'failed',
  startedAt: STARTED,
  finishedAt: FINISHED,
  inputs: ['task'],
  outputs: ['missing-log'],
  reason: 'Viewport test failed',
}

const screenshots: RunArtifact[] = [
  {
    id: 'opening-before',
    kind: 'screenshot',
    label: 'Opening on base',
    pairId: 'opening',
    side: 'before',
    path: 'evidence/before.png',
    viewport: { width: 800, height: 600 },
    mime: 'image/png',
    revision: BASE,
  },
  {
    id: 'opening-after-2',
    kind: 'screenshot',
    label: 'Opening in round 2',
    pairId: 'opening',
    side: 'after',
    path: 'evidence/after-round-2.png',
    viewport: { width: 800, height: 600 },
    mime: 'image/png',
    round: 2,
    revision: '792b3c0792b3c0',
  },
]

const current: SprowiRun = {
  id: 'new-run',
  project: 'example-app',
  task: '001-artwork',
  kind: 'run',
  status: 'running',
  directory: ARCHIVE + '/example-app/new-run',
  baseCommit: BASE,
  engine: 'codex',
  model: 'test-model',
  startedAt: STARTED,
  updatedAt: STARTED,
  finishedAt: null,
  stages: [retryStage, runningStage],
  artifacts: [
    { id: 'task', kind: 'input', label: 'Task brief', path: 'inputs/task.md' },
    { id: 'patch-2', kind: 'patch', label: 'Candidate patch', path: 'evidence/round 2.patch' },
    { id: 'missing-log', kind: 'log', label: 'Browser log', path: 'evidence/browser.log' },
    ...screenshots,
  ],
}

const legacy: SprowiRun = {
  ...current,
  id: 'old-run',
  task: '000-example',
  directory: ARCHIVE + '/example-app/old-run',
  status: 'verified',
  startedAt: null,
  finishedAt: null,
  stages: [],
  artifacts: [
    { id: 'result', kind: 'result', label: 'Result', path: 'result.json' },
    { id: 'report', kind: 'report', label: 'Archived run report', path: 'factory-bericht.html' },
    { id: 'outside', kind: 'log', label: 'Escaping link', path: 'outside.log' },
    { id: 'traversal', kind: 'log', label: 'Traversal path', path: '../sensitive.log' },
    { id: 'script', kind: 'log', label: 'Unexpected type', path: 'evidence/unexpected.command' },
  ],
}

function envelope(...runs: SprowiRun[]) {
  return JSON.stringify({ schemaVersion: 1, runs: runs.map(run => ({ ...run, schemaVersion: 1 })) })
}

test('Sprowi stages, local report links and screenshot evidence update without another cluster probe', { options: { theme: false } }, async ($, on) => {
  // GIVEN a running candidate with a failed round, a working round and a screenshot pair.
  const clock = mock.clock(on, { now: Date.parse(STARTED) })
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'factory' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: [ROOT + '/projects.yaml', ROOT + '/sprowi/cli.mjs'].includes(e.path) }))
  on('fs.read', (_, e) => {
    if (e.as === 'bytes') {
      expect(e.path).toMatch(/\/evidence\/(?:before|after-round-2)\.png$/)
      return { value: { base64: PNG } }
    }
    return { value: 'projects:\n  - name: example-app\n    deployed: true\n    kubectl_context: example-production\n' }
  })
  on('fs.stat', (_, e) => {
    const directories = new Set([ARCHIVE, current.directory, legacy.directory])
    if (directories.has(e.path)) return { value: { kind: 'dir', isLink: false, size: 0, mtimeMs: 1, realPath: e.path } }
    if (e.path === legacy.directory + '/outside.log') {
      return { value: { kind: 'file', isLink: true, size: 250, mtimeMs: 1, realPath: '/private/outside.log' } }
    }
    const available = ['report.html', 'inputs/task.md', 'evidence/round 2.patch',
      'evidence/before.png', 'evidence/after-round-2.png'].some(path => e.path === current.directory + '/' + path) ||
      ['result.json', 'factory-bericht.html', 'evidence/unexpected.command'].some(path => e.path === legacy.directory + '/' + path)
    return available ? { value: { kind: 'file', isLink: false, size: 250, mtimeMs: 1, realPath: e.path } } : { deny: 'No fixture at this path' }
  })
  let status = envelope(current, legacy)
  let probes = 0
  let reads = 0
  const filesOpened: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[0] === 'node') {
      expect(e.argv).toEqual(['node', ROOT + '/sprowi/cli.mjs', 'runs', '--json'])
      expect(e.init?.cwd).toBe(ROOT)
      reads += 1
      return { value: { ...OUT, stdout: status } }
    }
    if (e.argv[0] === 'kubectl') {
      probes += 1
      return { value: { ...OUT, stdout: '{"items":[]}' } }
    }
    if (e.argv[0] === 'open') {
      filesOpened.push(e.argv[1]!)
      return { value: OUT }
    }
    throw new Error('Unexpected process: ' + e.argv.join(' '))
  })

  on('ui.render', { component: 'Pane', requestId: 'native-image-probe' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    const { Image } = $.ui.resolve(e) as { Image?: ElementConstructor<ImageProps> }
    return <Box>{Image && <Image source={{ png: PNG }} columns={10} rows={5} alt="Probe" />}</Box>
  })

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await clock.settle()
  const desktop = await $.ui.mount({ plugin: 'startup-factory', surface: 'desktop', ...PANE, props: PROPS })
  expect(await desktop.find({ type: 'Text', text: 'example-app · running' })).toBeDefined()

  // WHEN the user opens a run and selects a failed stage, they can inspect its inputs and outputs.
  await desktop.press({ key: 'sprowi-runs' })
  expect(await desktop.find({ type: 'Text', text: 'Verify · Round 2' })).toBeDefined()
  expect(await desktop.find({ type: 'Button', key: 'artifact:input:patch-2' })).toBeDefined()
  await desktop.press({ key: 'stage:1/verify-1' })
  expect(await desktop.find({ type: 'Text', text: 'Verify · Round 1' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Viewport test failed' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Rein' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Raus' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Browser log · unavailable' })).toBeDefined()
  await desktop.press({ key: 'artifact:input:task' })
  await desktop.press({ key: 'open-stage' })
  expect(filesOpened).toEqual([
    'file:///factory%20workspace/sprowi/runs/example-app/new-run/inputs/task.md',
    'file:///factory%20workspace/sprowi/runs/example-app/new-run/report.html#stage-verify-1',
  ])

  // THEN a live refresh updates the result, preserves the selected stage and leaves cluster checks alone.
  const priorReads = reads
  const priorProbes = probes
  status = envelope({
    ...current,
    status: 'verified-with-findings',
    updatedAt: FINISHED,
    finishedAt: FINISHED,
    stages: [retryStage, { ...runningStage, status: 'passed', finishedAt: FINISHED }],
  }, legacy)
  await clock.advance(5_000)
  expect(reads).toBeGreaterThan(priorReads)
  expect(probes).toBe(priorProbes)
  expect(await desktop.find({ type: 'Text', text: 'Verified with findings' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Verify · Round 1' })).toBeDefined()

  await desktop.press({ key: 'stage:2/verify-2' })
  expect(await desktop.find({ type: 'Text', text: 'Before · 800×600' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'After · 800×600' })).toBeDefined()
  const imageProbe = await $.ui.mount({
    plugin: 'startup-factory', surface: 'desktop', component: 'Pane', requestId: 'native-image-probe', props: PROPS,
  })
  const desktopCanDrawImage = Boolean(await imageProbe.find({ type: 'Image' }))
  await imageProbe.unmount()
  const desktopPictures = await desktop.findAll({ type: 'Image' })
  expect(desktopPictures).toHaveLength(desktopCanDrawImage ? 2 : 0)
  for (const picture of desktopPictures) expect(picture.props).toMatchObject({ source: { png: PNG } })
  await desktop.press({ key: 'open-pair:opening-after-2' })
  expect(filesOpened.at(-1)).toBe('file:///factory%20workspace/sprowi/runs/example-app/new-run/report.html#pair-opening')

  await desktop.unmount()
  const terminal = await $.ui.mount({ plugin: 'startup-factory', surface: 'terminal', ...PANE, props: PROPS })
  const pictures = await terminal.findAll({ type: 'Image' })
  expect(pictures).toHaveLength(2)
  expect(pictures[0]?.props).toMatchObject({ source: { file: current.directory + '/evidence/before.png', format: 'png' } })
  expect(pictures[1]?.props).toMatchObject({ source: { file: current.directory + '/evidence/after-round-2.png', format: 'png' } })

  // THEN legacy results still link their safe file, and unsafe or missing files have no open action.
  await terminal.press({ key: 'run:example-app/old-run' })
  expect(await terminal.find({ type: 'Text', text: 'Stage history is unavailable for this run.' })).toBeDefined()
  expect(await terminal.find({ key: 'artifact:history:result' })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: 'Escaping link · unavailable' })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: 'Traversal path · unavailable' })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: 'Unexpected type · evidence/unexpected.command' })).toBeDefined()
  expect(await terminal.find({ key: 'open-stage' })).toBeUndefined()
  await terminal.press({ key: 'open-report' })
  expect(filesOpened.at(-1)).toBe('file:///factory%20workspace/sprowi/runs/example-app/old-run/factory-bericht.html')
  await terminal.unmount()
})

test('a missing or invalid runs response has its own recovery state', async ($, on) => {
  // GIVEN a legacy Hub that does not return the run schema.
  mock.clock(on, { now: 1_000 })
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_, e) => ({ value: [ROOT + '/projects.yaml', ROOT + '/sprowi/cli.mjs'].includes(e.path) }))
  on('fs.read', () => ({ value: 'projects:\n  - name: example-app\n' }))
  on('ui.status', () => ({ value: undefined }))
  let stdout = 'Incomplete response'
  on('process.run', () => ({ value: { ...OUT, stdout } }))

  // WHEN the user opens the runs view, it can recover without a new session.
  const ui = await $.ui.mount({ plugin: 'startup-factory', surface: 'desktop', ...PANE, props: PROPS })
  await ui.press({ key: 'sprowi-runs' })
  expect(await ui.find({ type: 'Text', text: 'Could not read the local Sprowi run history.' })).toBeDefined()
  stdout = envelope()
  await ui.press({ key: 'refresh-runs' })
  expect(await ui.find({ type: 'Text', text: 'No Sprowi runs yet.' })).toBeDefined()

  // THEN the portfolio view remains available.
  await ui.press({ key: 'sprowi-runs' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: 'example-app' })).toBeDefined()
  await ui.unmount()
})

