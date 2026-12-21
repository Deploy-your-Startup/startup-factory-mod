// The orders of the local Factory Hub, read through `startup factory runs`.
// Reading is all it does: orders are started, answered and approved in the Hub.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Order, OrderDetail, Orders, Station, StationStatus, Visit } from '../types'
import { crewOf, iconOf } from './line'
import type { Workpiece } from './hall'

const TICK_MS = 10_000
// Every reading is a job in the Hub, so an idle or absent Hub is asked rarely.
const LIST_MS = 30_000
const IDLE_MS = 2 * 60_000
const ABSENT_MS = 5 * 60_000
const LIST_LIMIT = '10'

const NONE: Orders = {
  list: [],
  detail: null,
  selected: null,
  selectedStation: null,
  hidden: [],
  listedAt: null,
  detailedAt: null,
  isReading: false,
}
const orders = atom({ plugin: 'startup-factory', key: 'orders' } as const, NONE)

const ORDER_STATES = new Set<string>(['waiting', 'running', 'queued', 'stopped', 'completed'])
const STATION_STATES = new Set<string>([
  'pending', 'previous', 'queued', 'running', 'waiting', 'passed', 'findings', 'failed', 'stopped',
])
const ID = /^[a-f0-9]{12}$/

type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, limit = 200) => (typeof value === 'string' ? value.slice(0, limit) : '')
const listOf = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRaw) : [])
const names = (value: unknown) => (Array.isArray(value) ? value.map(item => text(item, 80)).filter(Boolean).slice(0, 12) : [])
const time = (value: unknown) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}
const https = (value: unknown) => (typeof value === 'string' && /^https:\/\/[^\s@]+$/.test(value) ? value : undefined)
// The Hub is this machine's own: its links lead nowhere else. The app makes a
// link of http://localhost only, not of the address the CLI prints.
const local = (value: unknown) => {
  const path = typeof value === 'string' ? /^http:\/\/(?:127\.0\.0\.1|localhost)(:\d+\/[^\s]*)$/.exec(value)?.[1] : undefined
  return path === undefined ? undefined : `http://localhost${path}`
}
const stationState = (value: unknown): StationStatus =>
  typeof value === 'string' && STATION_STATES.has(value) ? (value as StationStatus) : 'pending'

function toOrder(raw: Raw): Order | undefined {
  if (typeof raw.id !== 'string' || !ID.test(raw.id) || !ORDER_STATES.has(String(raw.status))) return undefined
  const request = isRaw(raw.request) ? raw.request : undefined
  return {
    id: raw.id,
    project: text(raw.project, 80),
    line: text(raw.line, 80),
    title: text(raw.title, 160),
    status: raw.status as Order['status'],
    station: text(raw.station, 80),
    stationLabel: text(raw.stationLabel, 80),
    createdAt: time(raw.createdAt),
    request: request ? { kind: text(request.kind, 40), station: text(request.station, 80), summary: text(request.summary, 400) } : null,
    isReady: raw.isReady === true,
    url: local(raw.url),
  }
}

function toStation(raw: Raw): Station {
  const id = text(raw.id, 80)
  return {
    id,
    name: text(raw.name, 40) || id,
    crew: crewOf(raw.crew),
    icon: iconOf(raw.icon),
    isBranch: raw.role === 'rework',
    status: stationState(raw.status),
  }
}

function toVisit(raw: Raw): Visit {
  return {
    id: text(raw.id, 80),
    station: text(raw.station, 80),
    round: typeof raw.round === 'number' ? raw.round : 1,
    status: stationState(raw.status),
    startedAt: time(raw.startedAt),
    finishedAt: time(raw.finishedAt),
    model: text(raw.model, 80) || undefined,
    summary: text(raw.summary, 600),
    inputs: names(raw.inputs),
    inputRevision: text(raw.inputRevision, 80) || undefined,
    outputs: names(raw.outputs),
    outputRevision: text(raw.outputRevision, 80) || undefined,
  }
}

function toDetail(raw: Raw): OrderDetail | undefined {
  const order = toOrder(raw)
  if (order === undefined) return undefined
  return {
    id: order.id,
    status: order.status,
    isReady: order.isReady,
    error: text(raw.error, 400) || undefined,
    pullRequest: https(raw.pullRequest),
    stations: listOf(raw.stations).slice(0, 16).map(toStation),
    visits: listOf(raw.visits).slice(-60).map(toVisit),
  }
}

class Unavailable extends Error {}

async function ask($: EngineInterface, root: string, args: string[]): Promise<Raw> {
  const run = await $.process
    .run(['startup', 'factory', 'runs', ...args, '--json'], { cwd: root, timeoutMs: 40_000 })
    .catch(() => undefined)
  if (run === undefined) throw new Unavailable('Install the startup CLI to see orders.')
  if (run.exitCode !== 0) {
    if (/No such command/.test(run.stderr)) throw new Unavailable('Update the startup CLI to see orders.')
    const reason = run.stderr.trim().split('\n').at(-1)?.replace(/^Error:\s*/, '') ?? ''
    throw new Unavailable(reason.slice(0, 160) || 'Orders could not be read.')
  }
  const answer: unknown = run.isStdoutTruncated ? undefined : JSON.parse(run.stdout)
  if (!isRaw(answer) || answer.schemaVersion !== 1) throw new Unavailable('Update the Startup Factory mod to see orders.')
  return answer
}

export function isActive(status: Order['status']): boolean {
  return status === 'waiting' || status === 'running' || status === 'queued'
}

/** The order the hall shows: the chosen one, else the first that is under way. */
export function shownOrder(state: Orders): Order | undefined {
  return state.list.find(order => order.id === state.selected) ?? state.list.find(order => isActive(order.status))
}

export function readOrders($: EngineInterface): Promise<Orders> {
  return read($, orders)
}

/** Reads what is due; `isForced` reads now, whatever was read last. */
export async function refreshOrders($: EngineInterface, root: string, isForced = false): Promise<void> {
  const now = await $.clock.now()
  let before = NONE
  let isMine = false
  await update($, orders, state => {
    before = state
    isMine = !state.isReading
    return isMine ? { ...state, isReading: true } : state
  })
  if (!isMine) return

  try {
    const pause = before.problem ? ABSENT_MS : before.list.some(order => isActive(order.status)) ? LIST_MS : IDLE_MS
    const isListDue = isForced || before.listedAt === null || now - before.listedAt >= pause
    if (isListDue) {
      const answer = await ask($, root, ['list', '--limit', LIST_LIMIT])
      const list = listOf(answer.runs).map(toOrder).filter(order => order !== undefined)
      await update($, orders, state => ({ ...state, list, listedAt: now, problem: undefined }))
    } else if (before.problem) return

    const state = await read($, orders)
    const shown = shownOrder(state)
    if (shown === undefined) {
      if (state.detail) await update($, orders, x => ({ ...x, detail: null }))
      return
    }
    const isKnown = state.detail?.id === shown.id && state.detail.status === shown.status
    if (isForced || !isKnown || isActive(shown.status)) {
      const answer = await ask($, root, ['show', shown.id])
      const detail = isRaw(answer.run) ? toDetail(answer.run) : undefined
      await update($, orders, x => ({ ...x, detail: detail ?? null, detailedAt: now }))
    }
  } catch (error) {
    // What was read stays readable; the pane says that it is no longer live.
    const problem = error instanceof Unavailable ? error.message : 'Orders could not be read.'
    await update($, orders, state => ({ ...state, listedAt: now, problem }))
  } finally {
    await update($, orders, state => ({ ...state, isReading: false }))
  }
}

export function pollOrders($: EngineInterface, root: string, onRead: () => Promise<void>): void {
  // A reload can end while a reading was under way: nobody holds it any more.
  const begin = update($, orders, state => ({ ...state, isReading: false }))
  const tick = () => refreshOrders($, root).then(onRead).catch(() => undefined)
  void begin.then(tick, () => undefined)
  $.clock.every(TICK_MS, () => void tick())
}

export async function selectOrder($: EngineInterface, root: string, id: string): Promise<void> {
  await update($, orders, state => ({
    ...state,
    selected: state.selected === id ? null : id,
    selectedStation: null,
  }))
  await refreshOrders($, root)
}

export function selectStation($: EngineInterface, id: string): Promise<unknown> {
  return update($, orders, state => ({ ...state, selectedStation: state.selectedStation === id ? null : id }))
}

const requestKey = (order: Order) => `${order.id}/${order.request?.kind}/${order.request?.station}`

/** Orders that need a person and were not put aside, newest first. */
export function callsForYou(state: Orders): Order[] {
  if (state.problem) return []
  return state.list.filter(order => order.status === 'waiting' && !state.hidden.includes(requestKey(order)))
}

export function hideCall($: EngineInterface, order: Order): Promise<unknown> {
  return update($, orders, state => ({ ...state, hidden: [...state.hidden, requestKey(order)].slice(-50) }))
}

/** What stands on the belt: the parts are the evidence the order has so far. */
export function workpieceOf(detail: OrderDetail): Workpiece {
  const isDone = (...icons: Station['icon'][]) => {
    const stations = detail.stations.filter(station => icons.includes(station.icon))
    return stations.length > 0 && stations.every(station => station.status === 'passed')
  }
  const isBuilt = detail.isReady || isDone('build')
  const isChecked = detail.isReady || (isBuilt && isDone('flask'))
  const isReviewed = detail.isReady || (isChecked && isDone('lens', 'shield'))
  const pad = detail.stations.find(station => station.icon === 'launch')
  const current =
    detail.stations.find(station => station.status === 'running' || station.status === 'queued') ??
    detail.stations.find(station => station.status === 'waiting' || station.status === 'stopped' || station.status === 'failed') ??
    detail.stations.findLast(station => !station.isBranch && station.status === 'passed')
  return {
    station: (detail.isReady ? pad : current)?.id ?? '',
    parts: [isBuilt && ('hull' as const), isChecked && ('fins' as const), isReviewed && ('nose' as const)].filter(part => part !== false),
    isFlying: detail.isReady && pad !== undefined,
  }
}
