import { ALL, type Sets, namesIn } from './kinds/all'
import type { Band, Comp, Move, Repeats, Room, Settings, Unit } from './types'

export { FLAT, clean, cuts, flat, isDoing } from './kinds/bands'
export { SILENT } from './kinds/scale'

/** The five blocks of a song, in the order the sound takes. */
export const UNITS: Unit[] = ['eq', 'comp', 'room', 'delay', 'level']

/** Every knob's position, whether it does anything or not. `Settings` only has what is switched on. */
export type Desk = { eq: Band[]; comp: Comp; room: Room; delay: Repeats; level: number; riding: boolean }

/** The knobs at `s`. What `s` leaves out sits at a usual value and does nothing. */
export function deskFor(s: Settings): Desk {
  return {
    eq: s.eq.length > 0 ? s.eq : ALL.eq.rest,
    comp: s.comp ?? ALL.comp.rest,
    room: s.room ?? ALL.room.rest,
    delay: s.delay ?? ALL.delay.rest,
    level: s.level,
    riding: s.moves.length > 0,
  }
}

/** The desk block by block. The volume moves are the level's. */
const setsOf = (d: Desk): Sets => ({ ...d, level: { level: d.level, riding: d.riding } })
/** How one block's knobs are set, and the desk with other ones there. */
export const setOf = <U extends Unit>(d: Desk, unit: U): Sets[U] => setsOf(d)[unit]
export function withSet<U extends Unit>(d: Desk, unit: U, set: Sets[U]): Desk {
  const sets: Sets = { ...setsOf(d), [unit]: set }
  return { ...sets, ...sets.level }
}

const turnedDown = <U extends Unit>(d: Desk, unit: U) => withSet(d, unit, ALL[unit].untouched(setOf(d, unit)))
/** The same knobs turned down until they change nothing: only the amounts are left to find. */
export const untouched = (d: Desk): Desk => namesIn(ALL).reduce((now, unit) => turnedDown(now, unit), d)

export const BYPASS: Settings = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }

const isUsed = <U extends Unit>(d: Desk, unit: U) => ALL[unit].isDoing(setOf(d, unit))
/** What a unit adds when it is in. `moves` are the song's volume moves, on or off as a whole. */
const partOf = (d: Desk, unit: Unit, moves: Move[]): Partial<Settings> => (unit === 'level' ? { level: d.level, moves: d.riding ? moves : [] } : { [unit]: d[unit] })

/** Settings made of one desk per unit, or none where the unit is out. */
export function settingsFrom(deskOf: (unit: Unit) => Desk | null, moves: Move[]): Settings {
  return UNITS.reduce<Settings>((s, unit) => {
    const desk = deskOf(unit)
    return desk && isUsed(desk, unit) ? { ...s, ...partOf(desk, unit, moves) } : s
  }, BYPASS)
}

/** `d` with one unit's knobs where `to` has them. */
export const withUnit = (d: Desk, unit: Unit, to: Desk): Desk => withSet(d, unit, setOf(to, unit))

/** Whether `s` asks for anything from a unit. */
export const uses = (s: Settings, unit: Unit) =>
  ({ eq: s.eq.length > 0, comp: s.comp !== null, room: s.room !== null, delay: s.delay !== null, level: s.level !== 0 || s.moves.length > 0 })[unit]

export const without = (s: Settings, unit: Unit): Settings => ({
  ...s,
  ...{ eq: { eq: [] }, comp: { comp: null }, room: { room: null }, delay: { delay: null }, level: { level: 0, moves: [] } }[unit],
})
