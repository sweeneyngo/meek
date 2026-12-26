import { type Desk, setOf, withSet } from './desk'
import { hz } from './format'
import { type Unit as Known, type KnobId as KnownId, knobsOf, namesIn, perKind, tableOf, ALL } from './kinds/all'
import type { Knob as OneKnob, Scale } from './kinds/kind'
import { db, reaching } from './kinds/scale'
import * as typing from './kinds/typing'
import type { Unit } from './types'

export type { Scale } from './kinds/kind'
export { clamp, percent, place, valueAt } from './kinds/scale'

export type KnobId =
  | 'freq'
  | 'gain'
  | 'threshold'
  | 'ratio'
  | 'decay'
  | 'send'
  | 'high_cut'
  | 'low_cut'
  | 'width'
  | 'ms'
  | 'echo'
  | 'feedback'
  | 'level'

/** A knob, with the desk it is on. */
export type Knob = OneKnob<Desk>

const band = (d: Desk, i: number, change: { freq?: number; gain?: number }): Desk => ({
  ...d,
  eq: d.eq.map((b, j) => (i === j ? { ...b, ...change } : b)),
})

/** One kind's knobs, on the desk. */
const onDesk = <U extends Known>(unit: U): [KnownId, Knob][] =>
  knobsOf(unit).map(([id, knob]) => [
    id,
    { ...knob, get: (d, i) => knob.get(setOf(d, unit), i), set: (d, v, i) => withSet(d, unit, knob.set(setOf(d, unit), v, i)) },
  ])

export const KNOBS: Record<KnobId, Knob> = {
  ...tableOf(namesIn(ALL).flatMap(onDesk)),
  freq: {
    name: 'Frequency',
    scale: { lo: 80, hi: 18000, log: true },
    show: hz,
    get: (d, i) => d.eq[i]?.freq ?? 1000,
    set: (d, freq, i) => band(d, i, { freq }),
  },
  gain: {
    name: 'Gain',
    scale: { lo: -15, hi: 15 },
    show: db,
    get: (d, i) => d.eq[i]?.gain ?? 0,
    set: (d, gain, i) => band(d, i, { gain }),
  },
  level: {
    name: 'Vocal volume',
    scale: { lo: -24, hi: 24 },
    grows: 'both',
    show: db,
    typed: { name: 'level', unit: 'dB', show: typing.db },
    get: (d) => d.level,
    set: (d, level) => ({ ...d, level }),
  },
}

export const KNOBS_OF: Record<Unit, KnobId[]> = {
  ...perKind<KnobId[]>((unit) => knobsOf(unit).map(([id]) => id)),
  eq: ['freq', 'gain'],
  level: ['level'],
}

/** A knob's range, wide enough to reach `goal`: a very quiet render can need more than a fader has. */
export const scaleOf = (id: KnobId, goal: number): Scale => reaching(KNOBS[id], goal)
