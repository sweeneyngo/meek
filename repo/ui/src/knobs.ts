import type { Desk } from './desk'
import { SILENT } from './desk'
import { hz, num, signed } from './format'
import type { Unit } from './types'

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

export type Scale = { lo: number; hi: number; log?: boolean }

export type Knob = {
  name: string
  scale: Scale
  /** Smaller knobs are set once and left alone. */
  small?: boolean
  show: (v: number) => string
  get: (d: Desk, band: number) => number
  set: (d: Desk, v: number, band: number) => Desk
}

const db = (v: number) => `${signed(v)} dB`
const sent = (v: number) => (v <= SILENT + 0.2 ? 'Off' : db(v))
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
/** A gain in dB as the percentage most delays show. */
export const percent = (v: number) => Math.round(100 * 10 ** (v / 20))

const band = (d: Desk, i: number, change: { freq?: number; gain?: number }): Desk => ({
  ...d,
  eq: d.eq.map((b, j) => (i === j ? { ...b, ...change } : b)),
})

export const KNOBS: Record<KnobId, Knob> = {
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
  threshold: {
    name: 'Threshold',
    scale: { lo: -60, hi: 0 },
    show: db,
    get: (d) => d.comp.threshold,
    set: (d, threshold) => ({ ...d, comp: { ...d.comp, threshold } }),
  },
  ratio: {
    name: 'Ratio',
    scale: { lo: 1, hi: 12, log: true },
    show: (v) => `${num(v)} : 1`,
    get: (d) => d.comp.ratio,
    set: (d, ratio) => ({ ...d, comp: { ...d.comp, ratio } }),
  },
  decay: {
    name: 'Decay',
    scale: { lo: 0.2, hi: 8, log: true },
    show: (v) => `${num(v, 2)} s`,
    get: (d) => d.room.decay,
    set: (d, decay) => ({ ...d, room: { ...d.room, decay } }),
  },
  send: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    get: (d) => d.room.send,
    set: (d, send) => ({ ...d, room: { ...d.room, send } }),
  },
  high_cut: {
    name: 'High cut',
    scale: { lo: 1000, hi: 20000, log: true },
    small: true,
    show: hz,
    get: (d) => d.room.high_cut,
    set: (d, high_cut) => ({ ...d, room: { ...d.room, high_cut } }),
  },
  low_cut: {
    name: 'Low cut',
    scale: { lo: 20, hi: 1000, log: true },
    small: true,
    show: hz,
    get: (d) => d.room.low_cut,
    set: (d, low_cut) => ({ ...d, room: { ...d.room, low_cut } }),
  },
  width: {
    name: 'Width',
    scale: { lo: 0, hi: 1 },
    small: true,
    show: (v) => `${num(100 * v, 0)}%`,
    get: (d) => d.room.width,
    set: (d, width) => ({ ...d, room: { ...d.room, width } }),
  },
  ms: {
    name: 'Time',
    scale: { lo: 60, hi: 1000, log: true },
    show: (v) => `${num(v, 0)} ms`,
    get: (d) => d.delay.ms,
    set: (d, ms) => ({ ...d, delay: { ...d.delay, ms } }),
  },
  echo: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    get: (d) => d.delay.level,
    set: (d, level) => ({ ...d, delay: { ...d.delay, level } }),
  },
  feedback: {
    name: 'Feedback',
    scale: { lo: -30, hi: -1 },
    show: (v) => `${percent(v)}%`,
    get: (d) => d.delay.feedback,
    set: (d, feedback) => ({ ...d, delay: { ...d.delay, feedback } }),
  },
  level: {
    name: 'Vocal volume',
    scale: { lo: -24, hi: 24 },
    show: db,
    get: (d) => d.level,
    set: (d, level) => ({ ...d, level }),
  },
}

export const KNOBS_OF: Record<Unit, KnobId[]> = {
  eq: ['freq', 'gain'],
  comp: ['threshold', 'ratio'],
  room: ['decay', 'send', 'high_cut', 'low_cut', 'width'],
  delay: ['ms', 'echo', 'feedback'],
  level: ['level'],
}

/** A knob's range, wide enough to reach `goal`: a very quiet render can need more than a fader has. */
export function scaleOf(id: KnobId, goal: number): Scale {
  const scale = KNOBS[id].scale
  if (id !== 'level' && id !== 'threshold') return scale
  const reach = Math.ceil(Math.abs(goal) / 6 + 1) * 6
  return { lo: Math.min(scale.lo, -reach), hi: id === 'level' ? Math.max(scale.hi, reach) : scale.hi }
}

/** Where a value sits on its scale, from 0 to 1. */
export function place({ lo, hi, log = false }: Scale, v: number): number {
  return clamp(log ? Math.log(v / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo), 0, 1)
}

export function valueAt({ lo, hi, log = false }: Scale, at: number): number {
  const p = clamp(at, 0, 1)
  return log ? lo * (hi / lo) ** p : lo + (hi - lo) * p
}
