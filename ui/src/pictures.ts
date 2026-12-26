import { cuts } from './kinds/bands'
import type { Band } from './types'

const RATE = 48000

const LOW = 70
const HIGH = 18000
export const across = (freq: number, width: number) => (Math.log(freq / LOW) / Math.log(HIGH / LOW)) * width
export const freqAt = (x: number, width: number) => LOW * (HIGH / LOW) ** (x / width)

/** meek's 24 bands, a third of an octave each. */
export const CENTERS = Array.from({ length: 24 }, (_, i) => 1000 * 2 ** ((i - 11) / 3))

type Filter = { b: [number, number, number]; a: [number, number, number] }

/** The same filters meek and the browser use, to draw what an EQ does. */
function filter({ kind, freq, gain, bw }: Band): Filter {
  const a = 10 ** (gain / 40)
  const w = (2 * Math.PI * freq) / RATE
  const [cos, sin] = [Math.cos(w), Math.sin(w)]
  if (cuts(kind)) {
    const side = kind === 'low cut' ? 1 : -1
    const [b, alpha] = [(1 + side * cos) / 2, sin * Math.SQRT1_2]
    return { b: [b, -2 * side * b, b], a: [1 + alpha, -2 * cos, 1 - alpha] }
  }
  if (kind === 'bell') {
    const alpha = sin * Math.sinh(((Math.LN2 / 2) * bw * w) / sin)
    return { b: [1 + alpha * a, -2 * cos, 1 - alpha * a], a: [1 + alpha / a, -2 * cos, 1 - alpha / a] }
  }
  const s = kind === 'low shelf' ? -1 : 1
  const q = Math.sqrt(2 * a) * sin
  return {
    b: [a * (a + 1 + s * (a - 1) * cos + q), -2 * s * a * (a - 1 + s * (a + 1) * cos), a * (a + 1 + s * (a - 1) * cos - q)],
    a: [a + 1 - s * (a - 1) * cos + q, 2 * s * (a - 1 - s * (a + 1) * cos), a + 1 - s * (a - 1) * cos - q],
  }
}

function power([x, y, z]: [number, number, number], w: number): number {
  const re = x + y * Math.cos(w) + z * Math.cos(2 * w)
  const im = y * Math.sin(w) + z * Math.sin(2 * w)
  return re * re + im * im
}

/** What the bands add up to at `freq`, in dB. */
export function response(bands: Band[], freq: number): number {
  const w = (2 * Math.PI * freq) / RATE
  return bands.map(filter).reduce((sum, { a, b }) => sum + 10 * Math.log10(power(b, w) / power(a, w)), 0)
}

/** The loudest of each of `n` stretches of a curve. */
export function peaks(curve: ArrayLike<number>, n: number, from = 0, to = curve.length): number[] {
  const step = (to - from) / n
  return Array.from({ length: n }, (_, i) => {
    const start = Math.floor(from + i * step)
    const end = Math.max(start + 1, Math.floor(from + (i + 1) * step))
    let top = -Infinity
    for (let j = start; j < end; j++) top = Math.max(top, curve[j] ?? -Infinity)
    return top
  })
}

/** How loud the loud parts are. */
export function loud(curve: Float32Array): number {
  const heard = curve.filter((v) => v > -60).toSorted()
  return heard[Math.floor(heard.length * 0.85)] ?? -20
}
