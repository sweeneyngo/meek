/** Every kind of block, and tables made from them. */
import type { Knob, Kind } from './kind'
import { comp } from './comp'
import { delay } from './delay'
import { eq } from './eq'
import { level } from './level'
import { room } from './room'

/** A new kind is a file beside this one, and a line in this list. */
const LIST = { eq, comp, room, delay, level }

export type Unit = keyof typeof LIST
/** How the knobs of each kind are set. */
export type Sets = { [U in Unit]: (typeof LIST)[U]['rest'] }
type Ids = { [U in Unit]: keyof (typeof LIST)[U]['knobs'] }
/** Knobs are looked up by their name alone, so two kinds can't both have an `ms`: the later one would take the earlier one's place. */
type Shared = { [U in Unit]: Ids[U] & Ids[Exclude<Unit, U>] }[Unit]
/** TypeScript stops here, and says which knob needs another name, one at a time. */
type None<T extends never> = T
export type KnobId = Ids[Unit] | None<Shared>

export const ALL: { [U in Unit]: Kind<Sets[U], Ids[U]> } = LIST

/** The names in a table, and a table by names. TypeScript forgets on the way which names there are, so the first line of each says it. */
export function namesIn<K extends string>(table: Readonly<Record<K, unknown>>): K[]
export function namesIn(table: object): string[] {
  return Object.keys(table)
}
export function tableOf<K extends string, V>(rows: readonly (readonly [K, V])[]): Record<K, V>
export function tableOf<V>(rows: readonly (readonly [string, V])[]): Record<string, V> {
  return Object.fromEntries(rows)
}

/** One thing of every kind. */
export const perKind = <T>(of: (unit: Unit) => T): Record<Unit, T> => tableOf(namesIn(ALL).map((unit) => [unit, of(unit)]))

/** The knobs of one kind, by their names. */
export const knobsOf = <U extends Unit>(unit: U): [Ids[U], Knob<Sets[U]>][] => namesIn(ALL[unit].knobs).map((id) => [id, ALL[unit].knobs[id]])
