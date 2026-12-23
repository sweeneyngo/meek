import { clamp } from './knobs'
import type { Band } from './types'

export type Point = [number, number]

const RATE = 48000

export function line(points: Point[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
}

/** More points in between, so that a line through evenly spaced ones has no corners. */
export function soften(points: Point[]): Point[] {
  const at = (i: number): Point => points[clamp(i, 0, points.length - 1)] ?? [0, 0]
  const between = (i: number, t: number): Point => {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const mix = (k: 0 | 1) => b[k] + (t * (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])))) / 2
    return [mix(0), mix(1)]
  }
  return points.slice(0, -1).flatMap((_, i) => [0, 0.2, 0.4, 0.6, 0.8].map((t) => between(i, t))).concat(points.slice(-1))
}

/** The line with everything under it, down (or up) to `base`. */
export function area(points: Point[], base: number): string {
  const [first, last] = [points[0], points.at(-1)]
  if (!first || !last) return ''
  return `${line(points)}L${last[0].toFixed(1)} ${base}L${first[0].toFixed(1)} ${base}Z`
}

/** Maps decibels to pixels: `top` at 0 and `top - span` at `height`. */
export const drop = (top: number, span: number, height: number) => (v: number) => clamp(((top - v) / span) * height, 0, height)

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

/** How loud the loud parts are: 0 on the needles. */
export function loud(curve: Float32Array): number {
  const heard = curve.filter((v) => v > -60).toSorted()
  return heard[Math.floor(heard.length * 0.85)] ?? -20
}

/** A point on a dial, `at` running from 0 to 1 over 270 degrees. */
export function onDial(at: number, radius: number, middle: number): Point {
  const turn = ((-135 + 270 * at) * Math.PI) / 180
  return [middle + radius * Math.sin(turn), middle - radius * Math.cos(turn)]
}

export function arc(from: number, to: number, radius: number, middle: number): string {
  const [a, b] = [onDial(from, radius, middle), onDial(Math.max(to, from + 0.004), radius, middle)]
  const big = (to - from) * 270 > 180 ? 1 : 0
  return `M${a.map((v) => v.toFixed(1)).join(' ')}A${radius} ${radius} 0 ${big} 1 ${b.map((v) => v.toFixed(1)).join(' ')}`
}
