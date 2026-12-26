import { ALL, type Sets, type Unit as Known } from './kinds/all'
import type { Band, Comp, Move, Repeats, Room, Settings, Unit } from './types'

export { SILENT } from './kinds/scale'

export const UNITS: Unit[] = ['eq', 'comp', 'room', 'delay', 'level']

/** Every knob's position, whether it does anything or not. `Settings` only has what is switched on. */
export type Desk = { eq: Band[]; comp: Comp; room: Room; delay: Repeats; level: number; riding: boolean }

export const FLAT: Band = { kind: 'bell', freq: 3000, gain: 0, bw: 1 }

/** The knobs at `s`. What `s` leaves out sits at a usual value and does nothing. */
export function deskFor(s: Settings): Desk {
  return {
    eq: s.eq.length > 0 ? s.eq : [FLAT],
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
export const setOf = <U extends Known>(d: Desk, unit: U): Sets[U] => setsOf(d)[unit]
export function withSet<U extends Known>(d: Desk, unit: U, set: Sets[U]): Desk {
  const sets: Sets = { ...setsOf(d), [unit]: set }
  return { ...d, ...sets, ...sets.level }
}

/** A cut takes everything past its frequency away, and has no gain and no width. */
export const cuts = (kind: Band['kind']) => kind === 'low cut' || kind === 'high cut'
/** A band without what its kind can't have. A gain that a cut kept would come back unseen with the next bell. */
export const clean = (b: Band): Band => (cuts(b.kind) ? { ...b, gain: 0, bw: 1 } : b)
/** The band where it changes nothing. A cut always does something, so it becomes a bell. */
export const flat = (b: Band): Band => ({ ...b, kind: cuts(b.kind) ? 'bell' : b.kind, gain: 0 })

/** The same knobs turned down until they change nothing: only the amounts are left to find. */
export function untouched(d: Desk): Desk {
  return {
    eq: d.eq.map(flat),
    comp: ALL.comp.untouched(d.comp),
    room: ALL.room.untouched(d.room),
    delay: ALL.delay.untouched(d.delay),
    ...ALL.level.untouched(setOf(d, 'level')),
  }
}

/** Whether a band changes anything that can be heard. */
export const isDoing = (b: Band) => cuts(b.kind) || Math.abs(b.gain) >= 0.05

/** What a unit adds when it is in. `moves` are the song's volume moves, on or off as a whole. */
const PART: Record<Unit, (d: Desk, moves: Move[]) => Partial<Settings>> = {
  // Each band has its own filter, by its place. So a flat one stays, or those after it would move while it is dragged.
  eq: (d) => ({ eq: d.eq.some(isDoing) ? d.eq : [] }),
  comp: (d) => ({ comp: ALL.comp.isDoing(d.comp) ? d.comp : null }),
  room: (d) => ({ room: ALL.room.isDoing(d.room) ? d.room : null }),
  delay: (d) => ({ delay: ALL.delay.isDoing(d.delay) ? d.delay : null }),
  level: (d, moves) => ({ level: d.level, moves: d.riding ? moves : [] }),
}

export const BYPASS: Settings = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }

/** Settings made of one desk per unit, or none where the unit is out. */
export function settingsFrom(deskOf: (unit: Unit) => Desk | null, moves: Move[]): Settings {
  return UNITS.reduce<Settings>((s, unit) => {
    const desk = deskOf(unit)
    return desk ? { ...s, ...PART[unit](desk, moves) } : s
  }, BYPASS)
}

/** `d` with one unit's knobs where `to` has them. */
export function withUnit(d: Desk, unit: Unit, to: Desk): Desk {
  if (unit === 'level') return { ...d, level: to.level, riding: to.riding }
  return { ...d, [unit]: to[unit] }
}

/** Whether `s` asks for anything from a unit. */
export const uses = (s: Settings, unit: Unit) =>
  ({ eq: s.eq.length > 0, comp: s.comp !== null, room: s.room !== null, delay: s.delay !== null, level: s.level !== 0 || s.moves.length > 0 })[unit]

export const without = (s: Settings, unit: Unit): Settings => ({
  ...s,
  ...{ eq: { eq: [] }, comp: { comp: null }, room: { room: null }, delay: { delay: null }, level: { level: 0, moves: [] } }[unit],
})
