/** How numbers are typed. What is shown can be typed again, so a minus is the one on the keyboard. */
import { signed } from '../format'
import type { Knob, Setting, Typed } from './kind'
import { SILENT, clamp, reaching } from './scale'

export const db = (v: number) => `${signed(v).replace('−', '-')} dB`
export const hz = (f: number) => (Math.round(f) < 1000 ? `${f.toFixed(0)} Hz` : `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`)
export const sent = (v: number) => (v <= SILENT + 0.2 ? 'off' : db(v))

const NUMBER = /^([+-]?\d*\.?\d+) ?(k?)(:1|hz|db|ms|s|%)?$/
/** `-24.6 dB`, `3.0:1` or `3.2k` as a number. With another unit than its own, it isn't one. */
export function numberIn(text: string, unit: string): number | null {
  const [, digits, thousands, written = unit] = NUMBER.exec(text) ?? []
  if (digits === undefined || written !== unit || (thousands === 'k' && unit !== 'hz')) return null
  return Number(digits) * (thousands === 'k' ? 1000 : 1)
}

/** A knob as something to type. `goal` is where meek would put it, which can be further than a fader usually goes. */
export function typedKnob<S>(knob: Knob<S>, { name, unit, show, from = (n: number) => n }: Typed, goal: S): Setting<S> {
  const { get, set } = knob
  const { lo, hi } = reaching(knob, get(goal, 0))
  function read(text: string, now: S): S | null {
    if (text === show(lo)) return set(now, lo, 0)
    const value = from(numberIn(text, unit.toLowerCase()) ?? NaN)
    const near = clamp(value, lo, hi)
    return Number.isFinite(value) && show(near) === show(value) ? set(now, near, 0) : null
  }
  return { name, takes: unit === ':1' ? '<ratio>' : `<${unit}>`, range: `${show(lo)} to ${show(hi)}`, show: (now) => show(get(now, 0)), read }
}
