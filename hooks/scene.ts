// The factory hall behind the conversation: the hall of the AI factory page,
// drawn large and faint. It shows no order, so nothing in it runs: no lit
// lamp, no moving belt. Day is the hall in warm grey, night in anthracite.

import { HALL_STYLE, hall } from './hall'
import { STANDARD_LINE } from './line'

export const SCENE = 'factory-floor'
export const SCENE_ALT = 'A faint isometric factory hall with machines along a conveyor belt under lit windows'

const WIDTH = 1600
const HEIGHT = 1000

const DAY =
  '--floor:#dedbd4;--floor-l:#d0ccc4;--floor-r:#c4c0b7;--wall:#d6d2ca;--wall-t:#e6e3dc;--window:#f3d9a0;--belt:#c6c2ba;' +
  '--dash:#a8a49b;--path:#b3afa6;--cell-t:#f1efea;--cell-l:#d2cec6;--cell-r:#bfbbb2;--ink:#a09c93;--lamp:#a8a49b;--mark:#aaa69d'
const NIGHT =
  '--floor:#212326;--floor-l:#1b1c1f;--floor-r:#141517;--wall:#282a2d;--wall-t:#34373a;--window:#8d7f63;--belt:#141517;' +
  '--dash:#4a4e53;--path:#474a50;--cell-t:#5a5e64;--cell-l:#414449;--cell-r:#33363a;--ink:#2b2e32;--lamp:#696e76;--mark:#5f6369'

function draw(): string {
  // Names would be words behind words: the hall stands here unlettered.
  const stations = STANDARD_LINE.stations.map(station => ({ ...station, name: '' }))
  const { markup } = hall(stations, 900)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMid slice">`,
    `<style>svg{${NIGHT}}@media (prefers-color-scheme:light){svg{${DAY}}}${HALL_STYLE}</style>`,
    `<g opacity=".8" transform="translate(330 150) scale(1.35)">${markup}</g>`,
    '</svg>',
  ].join('')
}

export const FACTORY_SCENE = draw()
