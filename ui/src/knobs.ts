import { type Desk, setOf, withSet } from './desk'
import { ALL, type KnobId, knobsOf, namesIn, perKind, tableOf } from './kinds/all'
import type { Knob as KnobOf, Scale } from './kinds/kind'
import { reaching } from './kinds/scale'
import type { Unit } from './types'

export type { KnobId } from './kinds/all'
export type { Scale } from './kinds/kind'
export { clamp, percent, place, valueAt } from './kinds/scale'

/** A knob, and how it turns on the desk. */
export type Knob = KnobOf<Desk>

const onDesk = <U extends Unit>(unit: U): [KnobId, Knob][] =>
  knobsOf(unit).map(([id, knob]) => [
    id,
    { ...knob, get: (d, band) => knob.get(setOf(d, unit), band), set: (d, v, band) => withSet(d, unit, knob.set(setOf(d, unit), v, band)) },
  ])

export const KNOBS: Record<KnobId, Knob> = tableOf(namesIn(ALL).flatMap((unit) => onDesk(unit)))
export const KNOBS_OF: Record<Unit, KnobId[]> = perKind((unit) => knobsOf(unit).map(([id]) => id))

/** A knob's range, wide enough to reach `goal`: a very quiet render can need more than a fader has. */
export const scaleOf = (id: KnobId, goal: number): Scale => reaching(KNOBS[id], goal)
