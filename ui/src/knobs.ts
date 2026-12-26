import { type Desk, setOf, withSet } from './desk'
import { hz, num } from './format'
import { type Unit as Known, type KnobId as KnownId, knobsOf, namesIn, perKind, tableOf, ALL } from './kinds/all'
import type { Knob as OneKnob, Scale } from './kinds/kind'
import { SILENT, db, percent, reaching, sent } from './kinds/scale'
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
  decay: {
    name: 'Decay',
    scale: { lo: 0.2, hi: 8, log: true },
    show: (v) => `${num(v, 2)} s`,
    typed: { name: 'decay', unit: 's', show: (v) => `${v.toFixed(2)} s` },
    get: (d) => d.room.decay,
    set: (d, decay) => ({ ...d, room: { ...d.room, decay } }),
  },
  send: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    typed: { name: 'send', unit: 'dB', show: typing.sent },
    get: (d) => d.room.send,
    set: (d, send) => ({ ...d, room: { ...d.room, send } }),
  },
  high_cut: {
    name: 'High cut',
    scale: { lo: 1000, hi: 20000, log: true },
    show: hz,
    typed: { name: 'high-cut', unit: 'Hz', show: typing.hz },
    get: (d) => d.room.high_cut,
    set: (d, high_cut) => ({ ...d, room: { ...d.room, high_cut } }),
  },
  low_cut: {
    name: 'Low cut',
    scale: { lo: 20, hi: 1000, log: true },
    show: hz,
    typed: { name: 'low-cut', unit: 'Hz', show: typing.hz },
    get: (d) => d.room.low_cut,
    set: (d, low_cut) => ({ ...d, room: { ...d.room, low_cut } }),
  },
  width: {
    name: 'Width',
    scale: { lo: 0, hi: 1 },
    show: (v) => `${num(100 * v, 0)}%`,
    typed: { name: 'width', unit: '%', show: (v) => `${(100 * v).toFixed(0)} %`, from: (n) => n / 100 },
    get: (d) => d.room.width,
    set: (d, width) => ({ ...d, room: { ...d.room, width } }),
  },
  ms: {
    name: 'Time',
    scale: { lo: 60, hi: 1000, log: true },
    show: (v) => `${num(v, 0)} ms`,
    typed: { name: 'time', unit: 'ms', show: (v) => `${v.toFixed(0)} ms` },
    get: (d) => d.delay.ms,
    set: (d, ms) => ({ ...d, delay: { ...d.delay, ms } }),
  },
  echo: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    typed: { name: 'send', unit: 'dB', show: typing.sent },
    get: (d) => d.delay.level,
    set: (d, level) => ({ ...d, delay: { ...d.delay, level } }),
  },
  feedback: {
    name: 'Feedback',
    scale: { lo: -30, hi: -1 },
    show: (v) => `${percent(v)}%`,
    typed: { name: 'feedback', unit: '%', show: (v) => `${percent(v)} %`, from: (n) => 20 * Math.log10(n / 100) },
    get: (d) => d.delay.feedback,
    set: (d, feedback) => ({ ...d, delay: { ...d.delay, feedback } }),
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
  ...perKind<KnobId[]>((unit) => namesIn(ALL[unit].knobs)),
  eq: ['freq', 'gain'],
  room: ['decay', 'send', 'high_cut', 'low_cut', 'width'],
  delay: ['ms', 'echo', 'feedback'],
  level: ['level'],
}

/** A knob's range, wide enough to reach `goal`: a very quiet render can need more than a fader has. */
export const scaleOf = (id: KnobId, goal: number): Scale => reaching(KNOBS[id], goal)
