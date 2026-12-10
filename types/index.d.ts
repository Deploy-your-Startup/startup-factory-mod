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

export type Board = {
  root: string | null
  projects: Project[]
  refreshedAt: number | null
  isBusy: boolean
  error?: string
}

export type RunArtifact = {
  id: string
  kind: string
  label: string
  path?: string
  url?: string
  pairId?: string
  side?: 'before' | 'after'
  viewport?: { width: number; height: number }
  round?: number
  revision?: string
  mime?: string
}

export type RunStage = {
  id: string
  label: string
  round: number | null
  status: string
  startedAt: string | null
  finishedAt: string | null
  inputs: string[]
  outputs: string[]
  reason: string | null
}

export type SprowiRun = {
  id: string
  project: string
  task: string | null
  kind: string
  status: string
  directory: string
  baseCommit: string | null
  engine: string | null
  model: string | null
  startedAt: string | null
  updatedAt: string | null
  finishedAt: string | null
  stages: RunStage[]
  artifacts: RunArtifact[]
}

export type RunBoard = {
  root: string | null
  pollingRoot: string | null
  isLoading: boolean
  error?: string
  runs: SprowiRun[]
  isOpen: boolean
  selectedRun: string | null
  selectedStage: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'startup-factory': { board: Board; runs: RunBoard }
  }
}
