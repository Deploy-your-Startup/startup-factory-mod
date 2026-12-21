// The production line a factory.yaml describes, read far enough to draw it:
// the stations of the feature workflow in file order, who works at each, and
// which of them stand beside the belt instead of on it.

import type { Crew, Icon, Line, Station } from '../types'

type Kind = { name: string; crew: Crew; icon: Icon; isBranch?: true }

const KINDS: Record<string, Kind> = {
  specify: { name: 'Brief', crew: 'pair', icon: 'draft' },
  plan_review: { name: 'Plan review', crew: 'ai', icon: 'scan' },
  approval: { name: 'Approve', crew: 'human', icon: 'stamp' },
  implement: { name: 'Build', crew: 'ai', icon: 'build' },
  frontend: { name: 'Frontend', crew: 'ai', icon: 'build' },
  verify: { name: 'Checks', crew: 'machine', icon: 'flask' },
  check: { name: 'Checks', crew: 'machine', icon: 'flask' },
  review: { name: 'Review', crew: 'ai', icon: 'lens' },
  second_review: { name: 'Second review', crew: 'ai', icon: 'shield' },
  result: { name: 'Handoff', crew: 'machine', icon: 'launch' },
  rework: { name: 'Rework', crew: 'machine', icon: 'wrench', isBranch: true },
}

// The names the public factory.yaml example uses for the same stations.
const ALIASES: Record<string, string> = {
  prepare: 'specify',
  approve: 'approval',
  handoff: 'result',
  'feature.prepare': 'specify',
  'sprowi.plan-review': 'plan_review',
  'factory.approval': 'approval',
  'sprowi.implement': 'implement',
  'sprowi.verify': 'verify',
  'sprowi.review': 'review',
  'factory.rework': 'rework',
  'factory.handoff': 'result',
}

// End states and message targets, not places where work happens.
const HIDDEN = new Set(['stop', 'feedback'])
const CREWS = new Set<string>(['human', 'ai', 'pair', 'machine'])
const MAX_STATIONS = 12

const STANDARD = ['specify', 'plan_review', 'approval', 'implement', 'verify', 'review', 'rework', 'result']

function kindOf(name: string | undefined): Kind | undefined {
  if (name === undefined) return undefined
  const id = Object.hasOwn(ALIASES, name) ? ALIASES[name]! : name.replaceAll('-', '_')
  if (Object.hasOwn(KINDS, id)) return KINDS[id]
  const alias = id.replaceAll('_', '-')
  return Object.hasOwn(ALIASES, alias) ? KINDS[ALIASES[alias]!] : undefined
}

function toStation(id: string, fields: Record<string, string>): Station {
  const kind = kindOf(fields.role) ?? kindOf(fields.uses) ?? kindOf(id)
  const words = id.replaceAll(/[-_]+/g, ' ')
  // A station of the owner's own keeps its own name, whatever role it plays.
  const name = kindOf(id)?.name ?? words.charAt(0).toUpperCase() + words.slice(1)
  return {
    id,
    name,
    crew: CREWS.has(fields.crew ?? '') ? (fields.crew as Crew) : kind?.crew ?? 'machine',
    icon: kind?.icon ?? 'package',
    isBranch: kind?.isBranch === true,
  }
}

export const STANDARD_LINE: Line = {
  source: 'standard',
  stations: STANDARD.map(id => toStation(id, {})),
}

type Row = { indent: number; key: string; value: string }

function rowsOf(text: string): Row[] {
  const rows: Row[] = []
  // Lines under a block scalar (`instructions: |`) are prose, not keys.
  let proseUnder: number | null = null
  for (const raw of text.split('\n')) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    if (proseUnder !== null && indent > proseUnder) continue
    proseUnder = null
    const match = /^\s*["']?([\w.-]+)["']?:(?:\s+(.*))?$/.exec(raw.replace(/\s+#.*$/, ''))
    if (!match) continue
    const value = (match[2] ?? '').trim()
    if (/^[|>][+-]?\d?$/.test(value)) proseUnder = indent
    rows.push({ indent, key: match[1]!, value })
  }
  return rows
}

// The rows one level beneath `rows[at]`, each with where it stands.
function childrenOf(rows: Row[], at: number): number[] {
  const parent = at < 0 ? -1 : rows[at]!.indent
  const found: number[] = []
  let level: number | null = null
  for (let index = at + 1; index < rows.length && rows[index]!.indent > parent; index += 1) {
    level ??= rows[index]!.indent
    if (rows[index]!.indent === level) found.push(index)
  }
  return found
}

function fieldsOf(rows: Row[], at: number): Record<string, string> {
  const fields: Record<string, string> = {}
  const inline = /^\{(.*)\}$/.exec(rows[at]!.value)
  if (inline) {
    for (const [, key, value] of inline[1]!.matchAll(/([\w.-]+):\s*([^,{}]+)/g)) fields[key!] = value!.trim()
  }
  for (const child of childrenOf(rows, at)) fields[rows[child]!.key] = rows[child]!.value
  for (const key of Object.keys(fields)) fields[key] = fields[key]!.replace(/^["']|["']$/g, '')
  return fields
}

/** The feature line of a factory.yaml, or the standard line when it names none. */
export function readLine(text: string): Line {
  const rows = rowsOf(text)
  const named = (parent: number, key: string) => childrenOf(rows, parent).find(index => rows[index]!.key === key)
  const workflows = named(-1, 'workflows')
  if (workflows === undefined) return STANDARD_LINE
  const workflow = named(workflows, 'feature') ?? childrenOf(rows, workflows)[0]
  const list = workflow === undefined ? undefined : named(workflow, 'stations')
  if (list === undefined) return STANDARD_LINE
  const stations = childrenOf(rows, list)
    .filter(index => !HIDDEN.has(rows[index]!.key))
    .map(index => toStation(rows[index]!.key, fieldsOf(rows, index)))
    .slice(0, MAX_STATIONS)
  // A file that only adjusts one or two stations does not describe a line.
  return stations.filter(station => !station.isBranch).length < 3 ? STANDARD_LINE : { source: 'factory.yaml', stations }
}
