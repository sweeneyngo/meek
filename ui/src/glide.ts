import { type Desk, cuts, withUnit } from './desk'
import { KNOBS, KNOBS_OF, type KnobId, place, scaleOf, valueAt } from './knobs'
import type { Band, Unit } from './types'

/** Calls `step` from 0 to 1 and returns a way to stop it. */
export type Glide = (step: (at: number) => void) => () => void

/** How long a block's knobs turn, in ms. A match does five in a row, and someone waits for all of them. */
const TURN = 300
export const still = () => undefined

/** Turns the knobs by themselves, slowly enough to follow with eyes and ears. */
export const animate: Glide = (step) => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    step(1)
    return still
  }
  const begun = performance.now()
  let frame = 0
  const next = (t: number) => {
    const x = Math.min(1, Math.max(0, t - begun) / TURN)
    // Soft at both ends. Any softer, and most of so short a turn would stand still.
    step(x * x * (3 - 2 * x))
    if (x < 1) frame = requestAnimationFrame(next)
  }
  frame = requestAnimationFrame(next)
  return () => cancelAnimationFrame(frame)
}

/** Where a band starts that wasn't there: a bell or a shelf flat, a cut at the end of the scale, where it takes least. */
function fresh(band: Band): Band {
  const { lo, hi } = KNOBS.freq.scale
  return cuts(band.kind) ? { ...band, freq: band.kind === 'low cut' ? lo : hi } : { ...band, gain: 0 }
}

/** One unit's knobs part of the way from `a` to `b`. */
export function between(a: Desk, b: Desk, unit: Unit, at: number): Desk {
  if (at >= 1) return withUnit(a, unit, b)
  const eq = b.eq.map((band, i) => {
    const was = a.eq[i]
    return was?.kind === band.kind ? { ...band, freq: was.freq, gain: was.gain } : fresh(band)
  })
  const start = unit === 'eq' ? { ...a, eq } : a
  const move = (d: Desk, id: KnobId, i: number) => {
    const { get, set } = KNOBS[id]
    const scale = scaleOf(id, get(b, i))
    const [x, y] = [place(scale, get(start, i)), place(scale, get(b, i))]
    return set(d, valueAt(scale, x + (y - x) * at), i)
  }
  const bands = unit === 'eq' ? eq.map((_, i) => i) : [0]
  return bands.reduce((d, i) => KNOBS_OF[unit].reduce((e, id) => move(e, id, i), d), start)
}
