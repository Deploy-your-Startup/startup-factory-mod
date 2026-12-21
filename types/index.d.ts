export type Cluster =
  | { state: 'unknown' }
  | { state: 'checking' }
  | { state: 'ok'; running: number; total: number }
  | { state: 'error'; message: string }

export type Site =
  | { state: 'unknown' }
  | { state: 'checking' }
  | { state: 'ok'; status: number; ms: number }
  | { state: 'error'; message: string }

export type Project = {
  name: string
  kind: 'startup' | 'tooling'
  description?: string
  repo?: string
  url?: string
  isDeployed: boolean
  context?: string
  isCloned: boolean
  branch?: string
  dirty?: number
  ahead?: number
  behind?: number
  lastCommit?: string
  lastCommitAt?: number
  cluster: Cluster
  site: Site
}

export type Crew = 'human' | 'ai' | 'pair' | 'machine'
export type Icon = 'draft' | 'scan' | 'stamp' | 'build' | 'flask' | 'lens' | 'shield' | 'wrench' | 'launch' | 'package'

export type StationStatus =
  | 'pending'
  | 'previous'
  | 'queued'
  | 'running'
  | 'waiting'
  | 'passed'
  | 'findings'
  | 'failed'
  | 'stopped'
export type Station = { id: string; name: string; crew: Crew; icon: Icon; isBranch: boolean; status?: StationStatus }

// The orders `startup factory runs` reads from a local Factory Hub.
export type Order = {
  id: string
  project: string
  line: string
  title: string
  status: 'waiting' | 'running' | 'queued' | 'stopped' | 'completed'
  station: string
  stationLabel: string
  createdAt: number | null
  request: { kind: string; station: string; summary: string } | null
  /** A finished result, not merely an ended order. */
  isReady: boolean
  url?: string
}

export type Visit = {
  id: string
  station: string
  round: number
  status: StationStatus
  startedAt: number | null
  finishedAt: number | null
  model?: string
  summary: string
  inputs: string[]
  inputRevision?: string
  outputs: string[]
  outputRevision?: string
}

export type OrderDetail = {
  id: string
  status: Order['status']
  isReady: boolean
  error?: string
  pullRequest?: string
  stations: Station[]
  visits: Visit[]
}

export type Orders = {
  list: Order[]
  /** The one order whose stations are drawn. */
  detail: OrderDetail | null
  selected: string | null
  selectedStation: string | null
  /** Requests put aside above the prompt, by order and station. */
  hidden: string[]
  listedAt: number | null
  detailedAt: number | null
  isReading: boolean
  problem?: string
}

export type Board = {
  root: string | null
  projects: Project[]
  refreshedAt: number | null
  isBusy: boolean
  isToolingOpen?: boolean
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'startup-factory': { board: Board; orders: Orders }
  }
}
