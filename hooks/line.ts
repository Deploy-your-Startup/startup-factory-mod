// The words a station is described with, and the standard line of Factory Hub.

import type { Crew, Icon, Station } from '../types'

const CREWS = new Set<string>(['human', 'ai', 'pair', 'machine'])
const ICONS = new Set<string>(['draft', 'scan', 'stamp', 'build', 'flask', 'lens', 'shield', 'wrench', 'launch', 'package'])

export const crewOf = (value: unknown): Crew => (CREWS.has(String(value)) ? (value as Crew) : 'machine')
export const iconOf = (value: unknown): Icon => (ICONS.has(String(value)) ? (value as Icon) : 'package')

const station = (id: string, name: string, crew: Crew, icon: Icon, isBranch = false): Station => ({ id, name, crew, icon, isBranch })

export const STANDARD_LINE: Station[] = [
  station('specify', 'Brief', 'pair', 'draft'),
  station('plan_review', 'Plan review', 'ai', 'scan'),
  station('approval', 'Approve', 'human', 'stamp'),
  station('implement', 'Build', 'ai', 'build'),
  station('verify', 'Checks', 'machine', 'flask'),
  station('review', 'Review', 'ai', 'lens'),
  station('result', 'Handoff', 'machine', 'launch'),
  station('rework', 'Rework', 'machine', 'wrench', true),
]
