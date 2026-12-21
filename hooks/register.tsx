import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeSetArgs } from 'claude-code'

import type { Board, Cluster, Order, Project, Site, StationStatus, Visit } from '../types'
import { makeColors } from './make-colors.js'
import { hallAlt, hallSvg, worksSvg } from './hall'
import type { Lamp } from './hall'
import {
  callsForYou, hideCall, isActive, pollOrders, readOrders, refreshOrders, selectOrder, selectStation, shownOrder, workpieceOf,
} from './orders'
import { FACTORY_SCENE, SCENE, SCENE_ALT } from './scene'

const PANE = 'startup-factory'
const TITLE = 'Startup Factory'
const GIT_EVERY_MS = 2 * 60 * 1000

const EMPTY: Board = { root: null, projects: [], refreshedAt: null, isBusy: false }
const board = atom({ plugin: 'startup-factory', key: 'board' } as const, EMPTY)

// The factory look, in the colors of https://deploy-your-startup.com/ai-factory/:
// matte anthracite with one warm yellow, over the hall that hooks/scene.ts
// draws. Day is the same hall in warm grey.
const { theme: FACTORY_COLORS, problems: FACTORY_PROBLEMS } = makeColors({
  label: 'Startup Factory',
  roles: { accent: '#ffce74', danger: '#f18683', success: '#64dba0', warning: '#f4c572', pro: '#9cbedc' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#efece6',
        'surface-1': '#f5f3ee',
        'surface-2': '#faf9f6',
        'text-primary': '#1d1f22',
        'text-secondary': '#43464b',
        'text-muted': '#5b5e63',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#18191b',
        'surface-1': '#1c1e21',
        'surface-2': '#222427',
        'surface-3': '#27292d',
        'text-primary': '#eceef0',
        'text-secondary': '#c3c7cd',
        'text-muted': '#a4a9b0',
      },
    },
  },
})

const FACTORY_LOOK: ThemeSetArgs = {
  colors: FACTORY_COLORS,
  // Panels stay frosted enough to read on; the hall shows between them.
  backdrop: { scene: SCENE, glass: { blur: 10, opacity: 0.82 } },
}
// Tool calls are lettered like the signs on the factory floor.
const FACTORY_STYLE: ThemeSetArgs = { ...FACTORY_LOOK, style: { ToolUse: { fontFamily: ['code'] } } }

// Background work outlives the hook that started it (a reload, a session's
// end): a refusal then is nobody's to handle.
function quietly(work: Promise<unknown>): void {
  void work.catch(() => undefined)
}

async function paint($: EngineInterface): Promise<void> {
  try {
    await $.theme.set(FACTORY_STYLE)
  } catch {
    try {
      // An engine that takes no `style` still paints the rest.
      await $.theme.set(FACTORY_LOOK)
    } catch {
      // No $.theme on this engine: keep the app's own look.
    }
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

function refreshAll($: EngineInterface): void {
  quietly(refresh($))
  quietly(
    findRoot($)
      .then(root => (root === null ? undefined : refreshOrders($, root, true)))
      .then(() => showStatus($)),
  )
}

async function showStatus($: EngineInterface): Promise<void> {
  const { projects } = await read($, board)
  const startups = projects.filter(p => p.kind === 'startup')
  const live = startups.filter(isLive).length
  const broken = projects.filter(p => health(p) === 'bad').length
  const dirty = projects.filter(p => (p.dirty ?? 0) > 0).length
  const orders = await readOrders($)
  const waiting = callsForYou(orders).length
  const running = orders.problem ? 0 : orders.list.filter(o => o.status === 'running' || o.status === 'queued').length
  const parts = [`Factory ${live}/${startups.length} live`]
  if (waiting > 0) parts.push(`${waiting} waiting for you`)
  if (running > 0) parts.push(`${running} running`)
  if (dirty > 0) parts.push(`${dirty} dirty`)
  if (broken > 0) parts.push(`${broken} down`)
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
const HEALTH_WORD = { ok: 'Live', warn: 'Check', bad: 'Down', idle: 'Building' } as const
const HEALTH_RANK = { bad: 0, warn: 1, ok: 2, idle: 3 } as const

function byHealth(x: Project, y: Project): number {
  return HEALTH_RANK[health(x)] - HEALTH_RANK[health(y)]
}

const STATE_COLOR: Partial<Record<StationStatus | Order['status'], string>> = {
  running: 'success', waiting: 'warning', findings: 'warning', failed: 'error', stopped: 'error',
}
const STATE_WORD: Record<StationStatus | Order['status'], string> = {
  pending: 'not visited yet', previous: 'visited in an earlier round', queued: 'queued', running: 'working',
  waiting: 'waiting for you', passed: 'done', findings: 'findings, back to rework', failed: 'failed',
  stopped: 'stopped', completed: 'completed',
}
const REQUEST_WORD: Record<string, string> = { approval: 'your approval', budget: 'a higher budget', decision: 'your decision' }

function lasted(visit: Visit, now: number): string {
  if (visit.startedAt === null) return ''
  const seconds = Math.max(0, Math.round(((visit.finishedAt ?? now) - visit.startedAt) / 1000))
  const minutes = Math.floor(seconds / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`
}

function lampOf(p: Project): Lamp {
  return p.site.state === 'checking' || p.cluster.state === 'checking' ? 'checking' : health(p)
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'factory',
      description: 'Open the startup factory dashboard (all startups and their state)',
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
      $.clock.every(GIT_EVERY_MS, () => quietly(refresh($)))
      pollOrders($, root, () => showStatus($))
    }
    return started
  })

  on('command.run', { command: 'factory' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    quietly(refresh($).then(() => runChecks($)))
    return { text: 'Startup factory dashboard opened.' }
  })

  // Claude often commits, pulls or deploys during a turn: re-read git after each.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if ((await read($, board)).root !== null) quietly(refresh($))
    return done
  })

  // An order that waits for a person is easy to miss behind other work.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const [call, ...more] = callsForYou(await readOrders($))
    if (call === undefined || e.props.hasSurvey) return next(e)
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
        <Box flexShrink={1}>
          <Text wrap="truncate-end">
            <Text color="warning">● </Text>
            <Text bold>{call.project || 'An order'}</Text>
            {` waits for ${REQUEST_WORD[call.request?.kind ?? ''] ?? 'your answer'} at ${call.stationLabel}`}
            {more.length > 0 && <Text dimColor>{` · ${more.length} more`}</Text>}
          </Text>
        </Box>
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          {call.url && <Link href={call.url}>Open in Hub</Link>}
          <Button key="hide-call" label="Hide" onPress={() => void hideCall($, call).then(() => showStatus($))} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.props.scene !== SCENE || (e.surface !== 'desktop' && e.surface !== 'mobile')) return next(e)
    const { Svg } = $.ui.resolve(e)
    return <Svg source={FACTORY_SCENE} alt={SCENE_ALT} isInteractive />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    // The terminal draws no Svg: there the line and the works are words.
    const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
    const b = await read($, board)
    const orders = await readOrders($)
    const now = await $.clock.now()

    const startups = b.projects.filter(p => p.kind === 'startup').sort(byHealth)
    const live = startups.filter(isLive)
    const building = startups.filter(p => !isLive(p))
    const tooling = b.projects.filter(p => p.kind === 'tooling')
    const count = (list: Project[], state: Health) => list.filter(p => health(p) === state).length
    const dirtyIn = (list: Project[]) => list.filter(p => (p.dirty ?? 0) > 0).length
    const dirty = dirtyIn(b.projects)
    const down = count(b.projects, 'bad')
    const toCheck = count(b.projects, 'warn')

    // Minimized on the desktop app: the numbers alone, no controls.
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" paddingX={1}>
          <Text bold>
            {live.length}/{startups.length} live
          </Text>
          {callsForYou(orders).length > 0 && <Text color="warning">● {callsForYou(orders).length} waiting for you</Text>}
          <Box flexDirection="row" gap={1}>
            {down > 0 && <Text color="error">● {down} down</Text>}
            {toCheck > 0 && <Text color="warning">● {toCheck} to check</Text>}
            {dirty > 0 && <Text dimColor>{dirty} dirty</Text>}
            {down + toCheck + dirty === 0 && <Text color="success">● all clear</Text>}
          </Box>
        </Box>
      )
    }

    const git = (p: Project) => {
      if (!p.isCloned) return <Text dimColor>not cloned</Text>
      const changes = [
        (p.dirty ?? 0) > 0 && `${p.dirty} changed`,
        (p.ahead ?? 0) > 0 && `↑${p.ahead}`,
        (p.behind ?? 0) > 0 && `↓${p.behind}`,
      ].filter(Boolean)
      return (
        <Box flexDirection="row" gap={1}>
          <Text dimColor wrap="truncate-end">
            {p.branch ?? '?'}
            {p.lastCommitAt !== undefined && ` · ${ago(now - p.lastCommitAt)}`}
          </Text>
          {changes.length > 0 && <Text color="warning">{changes.join(' ')}</Text>}
        </Box>
      )
    }

    const site = (p: Project) => {
      if (!p.url) return null
      const s = p.site
      return (
        <Box flexDirection="row" gap={1}>
          <Link href={p.url}>{hostOf(p.url)}</Link>
          {s.state === 'ok' && (
            <Text color={s.status >= 500 ? 'error' : s.status >= 400 ? 'warning' : undefined} dimColor={s.status < 400}>
              {s.status} · {Math.round(s.ms)} ms
            </Text>
          )}
          {s.state === 'checking' && <Text dimColor>checking…</Text>}
          {s.state === 'error' && <Text color="error">offline</Text>}
        </Box>
      )
    }

    const pods = (p: Project) => {
      const c = p.cluster
      if (!p.context || c.state === 'unknown') return null
      if (c.state === 'checking') return <Text dimColor>checking pods…</Text>
      if (c.state === 'error') return <Text color="error">cluster unreachable</Text>
      const isReady = c.total > 0 && c.running === c.total
      return (
        <Text color={isReady ? undefined : 'warning'} dimColor={isReady}>
          {c.running}/{c.total} pods ready
        </Text>
      )
    }

    const orderOf = (p: Project) => {
      const order = orders.problem ? undefined : orders.list.find(o => o.project === p.name && isActive(o.status))
      return order && (
        <Text color={STATE_COLOR[order.status]} wrap="truncate-end">
          Order {STATE_WORD[order.status]} · {order.stationLabel}
        </Text>
      )
    }

    // One startup, one works: its lamp says how it is before any word does.
    const startup = (p: Project) => {
      const state = health(p)
      const problem = p.site.state === 'error' ? p.site.message : p.cluster.state === 'error' ? p.cluster.message : undefined
      return (
        <Box key={p.name} flexDirection="row" gap={2} marginBottom={1}>
          {Svg && (
            <Box flexShrink={0}>
              <Svg source={worksSvg(lampOf(p), isLive(p) && state !== 'bad')} alt={`${p.name}: ${HEALTH_WORD[state]}`} width={58} height={58} />
            </Box>
          )}
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Box flexDirection="row" gap={1}>
                {!Svg && <Text color={HEALTH_COLOR[state]}>●</Text>}
                {p.repo ? <Link href={p.repo}>{p.name}</Link> : <Text bold>{p.name}</Text>}
              </Box>
              {state !== 'idle' && <Text color={HEALTH_COLOR[state]}>{HEALTH_WORD[state]}</Text>}
            </Box>
            {site(p)}
            {pods(p)}
            {git(p)}
            {orderOf(p)}
            {problem && (
              <Text color="error" wrap="truncate-end">
                {problem}
              </Text>
            )}
          </Box>
        </Box>
      )
    }

    const tool = (p: Project) => (
      <Box key={p.name} flexDirection="row" justifyContent="space-between" gap={2}>
        {p.repo ? <Link href={p.repo}>{p.name}</Link> : <Text>{p.name}</Text>}
        {git(p)}
      </Box>
    )

    const heading = (label: string, note?: string) => (
      <Box flexDirection="row" gap={1} marginTop={1} marginBottom={1}>
        <Text bold>{label}</Text>
        {note && <Text dimColor>{note}</Text>}
      </Box>
    )

    const figure = (value: number, label: string, color?: string) => (
      <Box flexDirection="column">
        <Text bold color={value > 0 ? color : undefined} dimColor={value === 0}>
          {String(value)}
        </Text>
        <Text dimColor>{label}</Text>
      </Box>
    )

    const shown = shownOrder(orders)
    const detail = shown && orders.detail?.id === shown.id && orders.detail.stations.length > 0 ? orders.detail : undefined
    // Nothing moves that is not known to be moving: a Hub out of reach is a still picture.
    const isMoving = detail !== undefined && isActive(detail.status) && !orders.problem
    const station =
      detail?.stations.find(s => s.id === orders.selectedStation) ??
      detail?.stations.find(s => s.status === 'waiting' || s.status === 'running' || s.status === 'stopped') ??
      detail?.stations.findLast(s => s.status === 'passed' && !s.isBranch)
    const visits = detail?.visits.filter(v => v.station === station?.id).reverse() ?? []

    const visit = (v: Visit) => {
      const goods = (label: string, list: string[], revision?: string) => {
        const items = [...list, revision && `revision ${revision.slice(0, 7)}`].filter(Boolean)
        return items.length > 0 && (
          <Text wrap="wrap">
            <Text dimColor>{label} </Text>
            {items.join(', ')}
          </Text>
        )
      }
      return (
        <Box key={`visit-${v.id}`} flexDirection="column" marginTop={1}>
          <Text wrap="wrap">
            <Text color={STATE_COLOR[v.status]}>
              Round {v.round}: {STATE_WORD[v.status]}
            </Text>
            <Text dimColor>{[lasted(v, now), v.model].filter(Boolean).map(part => ` · ${part}`).join('')}</Text>
          </Text>
          {goods('In', v.inputs, v.inputRevision)}
          {v.summary !== '' && <Text wrap="wrap">{v.summary}</Text>}
          {goods('Out', v.outputs, v.outputRevision)}
        </Box>
      )
    }

    const orderPanel = shown && detail && (
      <Box flexDirection="column" marginBottom={1}>
        {Svg ? (
          <Svg source={hallSvg(detail.stations, workpieceOf(detail), isMoving)} alt={hallAlt(detail.stations)} />
        ) : (
          <Text wrap="wrap">
            {detail.stations
              .filter(s => !s.isBranch)
              .map(s => (s.status && STATE_COLOR[s.status] ? `${s.name} (${s.status})` : s.name))
              .join(' → ')}
          </Text>
        )}
        <Box flexDirection="row" justifyContent="space-between" gap={2}>
          <Text bold wrap="truncate-end">
            {shown.project || 'Order'}
          </Text>
          <Text color={orders.problem ? undefined : STATE_COLOR[detail.status]} dimColor={orders.problem !== undefined}>
            {detail.isReady ? 'result ready' : STATE_WORD[detail.status]}
          </Text>
        </Box>
        <Text wrap="wrap">{shown.title}</Text>
        {shown.request && shown.request.summary !== '' && (
          <Text color="warning" wrap="wrap">
            {shown.request.summary}
          </Text>
        )}
        {detail.error && (
          <Text color="error" wrap="wrap">
            {detail.error}
          </Text>
        )}
        <Box flexDirection="row" gap={2}>
          {shown.url && <Link href={shown.url}>Open in Hub</Link>}
          {detail.pullRequest && <Link href={detail.pullRequest}>Pull request</Link>}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" gap={1} marginTop={1}>
          {detail.stations.map(s => (
            <Button key={`station-${s.id}`} dimColor={s.id !== station?.id} onPress={() => void selectStation($, s.id)}>
              <Text color={STATE_COLOR[s.status ?? 'pending']}>{s.status === 'pending' || s.status === 'previous' ? '○' : '●'}</Text> {s.name}
            </Button>
          ))}
        </Box>
        {station && visits.length === 0 && (
          <Text dimColor>
            {station.name}: {STATE_WORD[station.status ?? 'pending']}
          </Text>
        )}
        {visits.slice(0, 3).map(visit)}
        {visits.length > 3 && <Text dimColor>{visits.length - 3} earlier rounds in the Hub</Text>}
      </Box>
    )

    const orderRow = (o: Order) => (
      <Box key={`row-${o.id}`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
        <Box flexDirection="column" flexShrink={1}>
          <Text wrap="truncate-end">
            <Text color={orders.problem ? undefined : STATE_COLOR[o.status]}>● </Text>
            {o.title}
          </Text>
          <Text dimColor wrap="truncate-end">
            {[o.project, `${STATE_WORD[o.status]}${o.status === 'completed' ? '' : ` at ${o.stationLabel}`}`, o.createdAt !== null && ago(now - o.createdAt)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Box>
        <Box flexShrink={0}>
          <Button
            key={`order-${o.id}`}
            label={o.id === orders.selected ? 'Close' : 'Show'}
            onPress={() => b.root !== null && void selectOrder($, b.root, o.id)}
          />
        </Box>
      </Box>
    )

    const toolingNotes = [
      String(tooling.length),
      count(tooling, 'warn') > 0 && `${count(tooling, 'warn')} behind`,
      dirtyIn(tooling) > 0 && `${dirtyIn(tooling)} dirty`,
    ].filter(Boolean)

    return (
      <Box flexDirection="column">
        {orderPanel}

        <Box flexDirection="row" justifyContent="space-between" gap={2}>
          {figure(live.length, 'live')}
          {figure(building.length, 'building')}
          {figure(dirty, 'dirty', 'warning')}
          {figure(toCheck, 'to check', 'warning')}
          {figure(down, 'down', 'error')}
        </Box>

        <Box flexDirection="row" alignItems="center" gap={1} marginTop={1}>
          <Button key="refresh" label="Refresh" onPress={() => refreshAll($)} />
          <Button key="clusters" label="Run checks" onPress={() => void runChecks($)} />
          <Text dimColor>{b.isBusy ? 'reading…' : b.refreshedAt !== null ? ago(now - b.refreshedAt) : ''}</Text>
        </Box>

        {b.error && <Text color="error">{b.error}</Text>}
        {b.projects.length === 0 && !b.error && <Text dimColor>Reading registry…</Text>}

        {(orders.list.length > 0 || orders.problem) && heading('Orders')}
        {orders.problem && (
          <Box marginBottom={orders.list.length > 0 ? 1 : 0}>
            <Text dimColor wrap="wrap">
              {orders.list.length > 0 && orders.detailedAt !== null && `Not live, last read ${ago(now - orders.detailedAt)}. `}
              {orders.problem}
            </Text>
          </Box>
        )}
        {orders.list.length > 0 && (
          <Box flexDirection="column" gap={1}>
            {orders.list.slice(0, 5).map(orderRow)}
          </Box>
        )}

        {live.length > 0 && heading('Live', `${live.length} of ${startups.length} startups`)}
        {live.map(startup)}
        {building.length > 0 && heading('Building', String(building.length))}
        {building.map(startup)}
        {tooling.length > 0 && (
          <Box flexDirection="row" marginTop={1}>
            <Button
              key="tooling"
              onPress={() => void update($, board, x => ({ ...x, isToolingOpen: !x.isToolingOpen }))}
            >
              {b.isToolingOpen ? 'Hide tooling' : 'Show tooling'} <Text dimColor>{toolingNotes.join(' · ')}</Text>
            </Button>
          </Box>
        )}
        {b.isToolingOpen && tooling.map(tool)}
      </Box>
    )
  })
}
