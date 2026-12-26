import { BYPASS, type Block, type Chain, fromSettings, setIn, toSettings } from './chain'
import type { Sets } from './kinds/all'
import type { Band, Comp, Move, Repeats, Room, Settings, Unit } from './types'

export { BYPASS, UNITS } from './chain'
export { FLAT, clean, cuts, flat, isDoing } from './kinds/bands'
export { SILENT } from './kinds/scale'

/** Every knob's position, whether it does anything or not. `Settings` only has what is switched on. */
export type Desk = { eq: Band[]; comp: Comp; room: Room; delay: Repeats; level: number; riding: boolean }

/** Where the knobs of a chain are. */
export function deskOf(chain: Chain): Desk {
  const { level, riding } = setIn(chain, 'level')
  return { eq: setIn(chain, 'eq'), comp: setIn(chain, 'comp'), room: setIn(chain, 'room'), delay: setIn(chain, 'delay'), level, riding }
}
/** The knobs at `s`. What `s` leaves out sits at a usual value and does nothing. */
export const deskFor = (s: Settings): Desk => deskOf(fromSettings(s))

/** The desk block by block. A desk only knows whether the volume moves are on, and the rack has them. */
const setsOf = (d: Desk): Sets => ({ ...d, level: { level: d.level, riding: d.riding, moves: [] } })
/** How one block's knobs are set, and the desk with other ones there. */
export const setOf = <U extends Unit>(d: Desk, unit: U): Sets[U] => setsOf(d)[unit]
export function withSet<U extends Unit>(d: Desk, unit: U, set: Sets[U]): Desk {
  const { level, ...sets }: Sets = { ...setsOf(d), [unit]: set }
  return { ...sets, level: level.level, riding: level.riding }
}

const setLike = <U extends Unit>(b: Block<U>, d: Desk): Block<U> => ({ ...b, set: setOf(d, b.unit) })
/** One block with its knobs where they are on a desk. That has no volume moves, so a fader keeps its own. */
export const turned = (b: Block, d: Desk): Block => (b.unit === 'level' ? { ...b, set: { ...b.set, level: d.level, riding: d.riding } } : setLike(b, d))

/** What can be heard of a desk. `moves` are the song's volume moves, on or off as a whole. */
export const settingsFrom = (d: Desk, moves: Move[]): Settings => toSettings(fromSettings({ ...BYPASS, moves }).map((b) => turned(b, d)))

/** `d` with one unit's knobs where `to` has them. */
export const withUnit = (d: Desk, unit: Unit, to: Desk): Desk => withSet(d, unit, setOf(to, unit))

/** Whether `s` asks for anything from a unit. */
export const uses = (s: Settings, unit: Unit) =>
  ({ eq: s.eq.length > 0, comp: s.comp !== null, room: s.room !== null, delay: s.delay !== null, level: s.level !== 0 || s.moves.length > 0 })[unit]

export const without = (s: Settings, unit: Unit): Settings => ({
  ...s,
  ...{ eq: { eq: [] }, comp: { comp: null }, room: { room: null }, delay: { delay: null }, level: { level: 0, moves: [] } }[unit],
})
