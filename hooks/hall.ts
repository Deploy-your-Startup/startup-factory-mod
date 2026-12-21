// The factory hall of https://deploy-your-startup.com/ai-factory/ as one SVG:
// the same isometric floor, belt, machines, crew marks and small works that
// Factory Hub draws (static/vendor/dys/hall.mjs there), without its links and
// moving rocket. Matte greys carry the drawing; color is for lamps alone.

import type { Crew, Icon, Station } from '../types'

const C = 0.866
const n = (value: number) => String(Math.round(value * 10) / 10)

type Point = readonly [number, number, number?]
const iso = ([X, Y, Z = 0]: Point): [number, number] => [(X - Y) * C, (X + Y) * 0.5 - Z]
const at = (points: Point[]) => points.map(point => iso(point).map(n).join(',')).join(' ')

type Faces = readonly [top: string, left: string, right: string]
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, [top, left, right]: Faces): string {
  return (
    `<polygon class="${left}" points="${at([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]])}"/>` +
    `<polygon class="${right}" points="${at([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]])}"/>` +
    `<polygon class="${top}" points="${at([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]])}"/>`
  )
}

// Lays flat artwork onto the floor, reading along the belt.
function onFloor(X: number, Y: number, Z = 0, scale = 1): string {
  const [x, y] = iso([X, Y, Z])
  const m = (value: number) => String(Math.round(value * scale * 1000) / 1000)
  return `matrix(${m(C)} ${m(0.5)} ${m(-C)} ${m(0.5)} ${n(x)} ${n(y)})`
}

const ICONS: Record<Icon, string> = {
  draft: 'M6 3.5h8l4 4v13H6z M14 3.5V8h4 M9 12h6 M9 15.5h5',
  scan: 'M5 4h12v5 M5 4v16h7 M8 8h5 M8 12h2 M18 17l3 3 M18.5 14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  stamp: 'M3 19v-1a6 6 0 0 1 10-4 M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M14 17l2 2 5-6',
  build: 'm8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  flask: 'M9.5 3.5h5 M10.5 3.5v6L5.5 18.2c-.8 1.4 0 2.3 1.4 2.3h10.2c1.4 0 2.2-.9 1.4-2.3L13.5 9.5v-6 M8 15h8',
  lens: 'M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0 M15 15l5.5 5.5 M8 10.7l1.9 1.9 3.3-3.6',
  shield: 'M12 3.5l7 2.5v5.5c0 4.2-2.8 7.2-7 9-4.2-1.8-7-4.8-7-9V6z M9 12l2.2 2.2L15.2 10',
  wrench: 'M19.5 7.5a4.5 4.5 0 0 1-6 5L7 19a2 2 0 0 1-3-3l6.5-6.5a4.5 4.5 0 0 1 5-6L13 6l.5 2.5L16 9z',
  launch: 'M12 3c3 2.5 4 6 3.5 10h-7C8 9 9 5.5 12 3z M8.5 13 6 17h3 M15.5 13 18 17h-3 M10 19h4',
  package: 'm3 8 9-5 9 5-9 5z M3 8v9l9 5 9-5V8 M12 13v9',
}

const human = (x: number, y: number) =>
  `<g class="mark" transform="translate(${n(x)} ${n(y)})"><circle cy="-19" r="3.6"/><rect x="-4" y="-14" width="8" height="14" rx="4"/></g>`
const spark = (x: number, y: number) =>
  `<path class="mark" transform="translate(${n(x)} ${n(y - 12)})" d="M0 -7l1.8 5.2 5.2 1.8-5.2 1.8L0 7l-1.8-5.2L-7 0l5.2-1.8z"/>`
const cog = (x: number, y: number) =>
  `<path class="mark" fill-rule="evenodd" transform="translate(${n(x - 7)} ${n(y - 19)}) scale(.9)" d="M8 1.5l1.3 1.8 2.2-.4.4 2.2 1.8 1.3-1 2 1 2-1.8 1.3-.4 2.2-2.2-.4L8 15.3l-1.3-1.8-2.2.4-.4-2.2-1.8-1.3 1-2-1-2 1.8-1.3.4-2.2 2.2.4z M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"/>`
const CREW_MARKS: Record<Crew, (x: number, y: number) => string> = {
  human,
  ai: spark,
  machine: cog,
  pair: (x, y) => human(x - 4, y) + spark(x + 11, y - 14),
}

const escape = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

// Two short lines fit in front of a machine where one long name would not.
function painted(name: string): string[] {
  const lines: string[] = []
  for (const word of name.toUpperCase().split(' ')) {
    const last = lines.at(-1)
    if (last !== undefined && `${last} ${word}`.length <= 8) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  // A name cut after two lines does not end on its joining sign.
  if (lines[1]?.endsWith(' &')) lines[1] = lines[1].slice(0, -2)
  return lines.slice(0, 2).map(line => (line.length > 9 ? `${line.slice(0, 8)}…` : line))
}

const STEP = 112
const BRANCH_Y = 106
const placeOf = (index: number) => 40 + index * STEP

function machine(station: Station, X: number, Y: number): string {
  const isPad = station.icon === 'launch'
  const w = station.isBranch ? 54 : 68
  const d = station.isBranch ? 40 : 50
  const h = isPad ? 6 : station.isBranch ? 18 : 26
  const [lampX, lampY] = iso([X + w / 2 - 5, Y - d / 2 + 5, h])
  const [crewX, crewY] = iso([X + w / 2 + 12, Y - 4])
  const [towerX, towerY] = iso([X - 26, Y - 20, h])
  const tower = isPad
    ? `<path class="pole" d="M${n(towerX)} ${n(towerY)}v-74 M${n(towerX)} ${n(towerY - 66)}h16 M${n(towerX)} ${n(towerY - 42)}h12 M${n(towerX)} ${n(towerY - 18)}h12"/>`
    : ''
  const words = painted(station.name)
    .map((line, index) => `<text class="word" y="${index * 17}">${escape(line)}</text>`)
    .join('')
  const [glowX, glowY] = iso([X, Y])
  return [
    `<g class="station ${station.status ?? 'idle'}"><ellipse class="glow" cx="${n(glowX)}" cy="${n(glowY + 6)}" rx="${station.isBranch ? 70 : 90}" ry="${station.isBranch ? 36 : 46}"/>`,
    box(X - w / 2, X + w / 2, Y - d / 2, Y + d / 2, 0, h, ['cell-t', 'cell-l', 'cell-r']),
    `<g transform="${onFloor(X, Y, h, station.isBranch ? 1.05 : 1.35)} translate(-12 -12)"><path class="paint" d="${ICONS[station.icon]}"/></g>`,
    tower,
    `<path class="pole" d="M${n(lampX)} ${n(lampY)}v-20"/><circle class="lamp" cx="${n(lampX)}" cy="${n(lampY - 22)}" r="3.6"/>`,
    CREW_MARKS[station.crew](crewX, crewY),
    `<g transform="${onFloor(X - w / 2, Y + (station.isBranch ? 42 : 84))}">${words}</g></g>`,
  ].join('')
}

// The rocket every order builds. Its parts are the evidence so far: a dashed
// plan, the hull once built, fins once checked, the nose once reviewed.
export type Workpiece = { station: string; parts: Array<'hull' | 'fins' | 'nose'>; isFlying: boolean }

function rocket({ parts, isFlying }: Workpiece, X: number, Y: number, Z: number): string {
  const [x, y] = iso([X, Y, Z])
  const has = (part: Workpiece['parts'][number]) => parts.includes(part)
  return [
    `<g transform="translate(${n(x)} ${n(y)}) scale(${isFlying ? 1.35 : 0.9})"><g class="rocket${isFlying ? ' flying' : ''}">`,
    isFlying ? '<path class="fire" d="M-8 -5Q-10 10 0 34Q10 10 8 -5Z"/>' : '',
    '<path class="plan" d="M0 -64C7 -56 10 -49 10 -44L10 -24L19 -6L10 -10L8 -4L-8 -4L-10 -10L-19 -6L-10 -24L-10 -44C-10 -49 -7 -56 0 -64Z"/>',
    has('fins') ? '<path class="trim" d="M-10 -24L-19 -6L-10 -10ZM10 -24L19 -6L10 -10Z"/>' : '',
    has('hull') ? '<path class="hull" d="M-10 -44.5H10V-10L8 -4H-8L-10 -10Z"/><path class="trim" d="M-10 -28H10V-25.5H-10Z"/>' : '',
    has('nose') ? '<path class="trim" d="M0 -64C7 -56 10 -49 10 -44H-10C-10 -49 -7 -56 0 -64Z"/><circle class="port" cy="-35" r="4"/>' : '',
    '</g></g>',
  ].join('')
}

type Hall = { markup: string; left: number; top: number; width: number; height: number }

/** The hall of a line; `apron` is how much bare floor runs on around it. */
export function hall(stations: Station[], apron = 0, workpiece?: Workpiece): Hall {
  const spine = stations.filter(station => !station.isBranch)
  const branches = stations.filter(station => station.isBranch)
  const last = placeOf(Math.max(0, spine.length - 1))
  const L = -30 - apron
  const R = last + 74 + apron
  const back = -112
  const front = (branches.length > 0 ? BRANCH_Y + 50 : 92) + apron

  // Rework stands under the checks that send work back and the build it returns to.
  const indexOf = (icon: Icon) => spine.findIndex(station => station.icon === icon)
  const build = Math.max(0, indexOf('build'))
  const checks = indexOf('flask') < 0 ? spine.length - 1 : indexOf('flask')
  const branchAt = (index: number) => (placeOf(build) + placeOf(checks)) / 2 + 20 + index * 104
  const returns = branches
    .map((_, index) => {
      const X = branchAt(index)
      const from = placeOf(checks) + 48
      const to = placeOf(build) + 48
      return (
        `<polyline class="path" points="${at([[from, 26], [from, BRANCH_Y], [X + 32, BRANCH_Y]])}"/>` +
        `<polyline class="path" points="${at([[X - 32, BRANCH_Y], [to - 10, BRANCH_Y], [to - 10, 26]])}"/>`
      )
    })
    .join('')

  const windows: string[] = []
  for (let X = L + 26; X + 44 < R - 10; X += 80) {
    windows.push(`<polygon class="win" points="${at([[X, back, 66], [X + 44, back, 66], [X + 44, back, 38], [X, back, 38]])}"/>`)
  }
  const left = iso([L, front])[0] - 4
  const right = iso([R, back - 8])[0] + 4
  const top = iso([L, back - 8, 84])[1] - 4
  const bottom = iso([R, front, -14])[1] + 4
  const spineAt = spine.findIndex(station => station.id === workpiece?.station)
  const branchIndex = branches.findIndex(station => station.id === workpiece?.station)
  const isBusy = stations.some(station => station.status === 'running')
  const cargo =
    workpiece === undefined || (spineAt < 0 && branchIndex < 0)
      ? ''
      : spineAt < 0
        ? rocket(workpiece, branchAt(branchIndex) - 40, BRANCH_Y + 26, 0)
        : workpiece.isFlying
          ? rocket(workpiece, placeOf(spineAt), -44, 6)
          : rocket(workpiece, placeOf(spineAt) - 24, 12, 2)
  const beltStart = -30 - apron
  const beltEnd = last - 20
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    markup: [
      box(L, R, back - 8, front, -14, 0, ['slab-t', 'slab-l', 'slab-r']),
      box(L, R, back - 8, back, 0, 84, ['wall-t', 'wall-l', 'wall-r']),
      windows.join(''),
      box(beltStart, beltEnd, 0, 24, -2, 2, ['belt-t', 'belt-s', 'belt-s']),
      `<polyline class="belt-run${isBusy ? ' moving' : ''}" points="${at([[beltStart, 12, 2], [beltEnd, 12, 2]])}"/>`,
      returns,
      spine.map((station, index) => machine(station, placeOf(index), -44)).join(''),
      branches.map((station, index) => machine(station, branchAt(index), BRANCH_Y)).join(''),
      cargo,
    ].join(''),
  }
}

export type Lamp = 'ok' | 'warn' | 'bad' | 'idle' | 'checking'
const LAMPS: Record<Lamp, string> = {
  ok: '#4fc48c',
  warn: '#f4c572',
  bad: '#f18683',
  checking: '#ffce74',
  idle: '#7d8187',
}

// One startup as a small works: a sawtooth hall, a chimney and a signal lamp.
// Lit windows and smoke mean that it is live, never decoration.
function drawWorks(lamp: Lamp, isLive: boolean): string {
  const teeth = [0, 1, 2]
    .map(index => {
      const x0 = index * 50
      const x1 = x0 + 50
      return (
        `<polygon class="glass" points="${at([[x1, -50, 34], [x1, 10, 34], [x1, 10, 52], [x1, -50, 52]])}"/>` +
        `<polygon class="top" points="${at([[x0, -50, 34], [x1, -50, 52], [x1, 10, 52], [x0, 10, 34]])}"/>` +
        `<polygon class="face" points="${at([[x0, 10, 34], [x1, 10, 52], [x1, 10, 34]])}"/>`
      )
    })
    .join('')
  const windows = [0, 1, 2, 3]
    .map(index => 12 + index * 26)
    .map(X => `<polygon class="win" points="${at([[X, 10, 26], [X + 14, 10, 26], [X + 14, 10, 12], [X, 10, 12]])}"/>`)
    .join('')
  const [smokeX, smokeY] = iso([32, -60, 96])
  const smoke = isLive
    ? `<g transform="translate(${n(smokeX)} ${n(smokeY)})">${[0, 1, 2].map(puff => `<circle class="smoke" r="6" style="animation-delay:${n(puff * 2.4)}s"/>`).join('')}</g>`
    : ''
  const [poleX, poleY] = iso([190, -4])
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 -112 212 212">',
    `<style>.top{fill:${isLive ? '#b7bdc5' : '#8b9098'}}.face{fill:${isLive ? '#949aa2' : '#727780'}}.side{fill:${isLive ? '#727780' : '#5a5e64'}}`,
    `.glass{fill:#3b3e43}.win{fill:${isLive ? '#ffdfaa' : '#4a4e53'}}.pole{stroke:#7d8187;stroke-width:4;fill:none}.lamp{fill:${LAMPS[lamp]}}`,
    '.smoke{fill:#a4a9b0;opacity:0;animation:rise 7.2s ease-out infinite}',
    '@keyframes rise{0%{transform:scale(.5);opacity:0}14%{opacity:.5}100%{transform:translate(14px,-40px) scale(2.2);opacity:0}}',
    '@media (prefers-reduced-motion:reduce){.smoke{animation:none}}</style>',
    smoke,
    box(26, 38, -66, -54, 0, 96, ['top', 'face', 'side']),
    box(0, 150, -50, 10, 0, 34, ['top', 'face', 'side']),
    windows,
    teeth,
    `<path class="pole" d="M${n(poleX)} ${n(poleY)}v-52"/><circle class="lamp" cx="${n(poleX)}" cy="${n(poleY - 60)}" r="13"/>`,
    '</svg>',
  ].join('')
}

const works = new Map<string, string>()
export function worksSvg(lamp: Lamp, isLive: boolean): string {
  const key = `${lamp}/${isLive}`
  let drawn = works.get(key)
  if (drawn === undefined) works.set(key, (drawn = drawWorks(lamp, isLive)))
  return drawn
}

// `--name` colors are set by whoever draws the hall, so one drawing serves the
// pane's night hall and the backdrop in both modes.
export const HALL_STYLE = [
  '.glow{opacity:0}.slab-t{fill:var(--floor)}.slab-l{fill:var(--floor-l)}.slab-r{fill:var(--floor-r)}',
  '.wall-t{fill:var(--wall-t)}.wall-l{fill:var(--wall)}.wall-r{fill:var(--floor-l)}',
  '.win{fill:var(--window)}.belt-t{fill:var(--belt)}.belt-s{fill:var(--floor-r)}',
  '.belt-run{fill:none;stroke:var(--dash);stroke-width:2;stroke-dasharray:4 14}',
  '.path{fill:none;stroke:var(--path);stroke-width:1.6;stroke-dasharray:3 6;stroke-linecap:round}',
  '.cell-t{fill:var(--cell-t)}.cell-l{fill:var(--cell-l)}.cell-r{fill:var(--cell-r)}',
  '.paint{fill:none;stroke:var(--ink);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}',
  '.pole{fill:none;stroke:var(--path);stroke-width:1.6}.lamp{fill:var(--lamp)}.mark{fill:var(--mark)}',
  '.word{font:650 15px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.08em;fill:var(--word)}',
].join('')

const NIGHT =
  '--floor:#26282c;--floor-l:#1d1e21;--floor-r:#141517;--wall:#2c2e32;--wall-t:#3b3e43;--window:#d7c7aa;--belt:#141517;' +
  '--dash:#696e76;--path:#6d7177;--cell-t:#cfd4da;--cell-l:#949aa2;--cell-r:#727780;--ink:#2b2e32;--lamp:#7d8187;--mark:#b7bdc5;--word:#dfe2e6'

// What a lamp says while an order is drawn, as Factory Hub draws it: lit blocks
// have work behind them, green runs, sand calls a person, red stopped.
const LIT = [
  '.station.pending,.station.previous,.station.queued{--cell-t:#4b4f55;--cell-l:#3b3e43;--cell-r:#33363a;--ink:#9ba0a7;--mark:#7d8187;--word:#a4a8ae;--lamp:#52565b}',
  '.station.running{--cell-t:#f3f4f6;--lamp:#64dba0;--word:#fff}.station.running .glow{fill:#64dba0;opacity:.2}',
  '.station.waiting,.station.findings{--cell-t:#ecd9b4;--cell-l:#b3a58b;--cell-r:#8f846f;--lamp:#f4c572}',
  '.station.waiting{--word:#ffdfaa}.station.waiting .glow{fill:#f4c572;opacity:.28}',
  '.station.failed,.station.stopped{--cell-t:#e0bab5;--cell-l:#a58783;--cell-r:#826a67;--lamp:#f18683}',
  '.station.running .lamp,.station.waiting .lamp,.station.failed .lamp,.station.stopped .lamp{r:5.5px}',
  '.plan{fill:#ffce74;fill-opacity:.12;stroke:#ffdfaa;stroke-width:1.2;stroke-dasharray:3 3}',
  '.hull{fill:#f3f1ee}.trim{fill:#f1a24f}.port{fill:#3b3e43}.fire{fill:#ffce74}.flying{transform:translateY(-70px)}',
].join('')
// Motion is for an order that is known to be moving right now.
const MOTION = [
  '.moving{animation:flow .9s linear infinite}.station.running .lamp{animation:blink 1.6s ease-in-out infinite}',
  '.station.waiting .glow{animation:breathe 2.4s ease-in-out infinite}',
  '@keyframes flow{to{stroke-dashoffset:-18}}@keyframes blink{50%{opacity:.35}}@keyframes breathe{50%{opacity:.1}}',
].join('')
const LIFTOFF =
  '.flying{animation:lift 5s cubic-bezier(.5,0,.3,1) 1}@keyframes lift{0%,20%{transform:none}100%{transform:translateY(-70px)}}'
const STILL = '@media (prefers-reduced-motion:reduce){*{animation:none!important}}'

const MAX_HALLS = 12
const halls = new Map<string, string>()

/** The pane's picture of the line, on its own dark ground in either mode. */
export function hallSvg(stations: Station[], workpiece?: Workpiece, isMoving = false): string {
  const key = JSON.stringify([stations, workpiece, isMoving])
  let drawn = halls.get(key)
  if (drawn === undefined) {
    const { markup, left, top, width, height } = hall(stations, 0, workpiece)
    const style = [`svg{${NIGHT}}`, HALL_STYLE, LIT, isMoving ? MOTION : '', workpiece?.isFlying ? LIFTOFF : '', STILL]
    drawn =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[left, top, width, height].map(n).join(' ')}">` +
      `<style>${style.join('')}</style>${markup}</svg>`
    if (halls.size >= MAX_HALLS) halls.clear()
    halls.set(key, drawn)
  }
  return drawn
}

export function hallAlt(stations: Station[]): string {
  const say = ({ name, status }: Station) => (status === undefined || status === 'pending' ? name : `${name} (${status})`)
  const names = stations.filter(station => !station.isBranch).map(say)
  const beside = stations.filter(station => station.isBranch).map(say)
  return `Factory hall with the line ${names.join(', ')}${beside.length > 0 ? `; ${beside.join(', ')} beside the belt` : ''}`
}
