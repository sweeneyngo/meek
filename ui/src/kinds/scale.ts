/** Where a knob's value sits on its scale, and how it reads there. */
import { signed } from '../format'
import type { Knob, Scale } from './kind'

/** At or under this, a send is off. */
export const SILENT = -40

/** The small pictures of a reverb and an echo are this many seconds wide, and reach this far down in dB. */
export const WIDE = 2
export const DEEP = 46

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
/** A gain in dB as the percentage most delays show. */
export const percent = (v: number) => Math.round(100 * 10 ** (v / 20))

export const db = (v: number) => `${signed(v)} dB`
export const sent = (v: number) => (v <= SILENT + 0.2 ? 'Off' : db(v))

/** A knob's range, wide enough to reach `goal`: a very quiet render can need more than a fader has. */
export function reaching({ scale, grows }: Pick<Knob<never>, 'scale' | 'grows'>, goal: number): Scale {
  if (!grows) return scale
  const reach = Math.ceil(Math.abs(goal) / 6 + 1) * 6
  return { lo: Math.min(scale.lo, -reach), hi: grows === 'both' ? Math.max(scale.hi, reach) : scale.hi }
}

/** Where a value sits on its scale, from 0 to 1. */
export function place({ lo, hi, log = false }: Scale, v: number): number {
  return clamp(log ? Math.log(v / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo), 0, 1)
}

export function valueAt({ lo, hi, log = false }: Scale, at: number): number {
  const p = clamp(at, 0, 1)
  return log ? lo * (hi / lo) ** p : lo + (hi - lo) * p
}
