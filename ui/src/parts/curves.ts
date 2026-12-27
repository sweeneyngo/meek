import { clamp } from '../knobs'
import { CENTERS, across, freqAt, loud, peaks, response } from '../pictures'
import type { Band, Echo, Fit, Phrase } from '../types'
import type { Paint, Screen } from './screen'

/** From the top of a picture to its bottom, in dB. */
export type Range = { top: number; span: number }
/** Where `db` stands, from 0 at the bottom to 1 at the top. Not held inside: what drags it has to know where it is. */
export const upOf = ({ top, span }: Range) => (db: number) => 1 - (top - db) / span
export const dbAt = ({ top, span }: Range, up: number) => top - (1 - up) * span
/** A gain or a cut on an EQ's picture: nothing in the middle, and 15 dB still inside it. */
export const gainUp = (gain: number) => 0.5 + gain / 34
export const gainAt = (up: number) => (up - 0.5) * 34

const rowOf = ({ h }: Screen, up: number) => clamp(Math.round(h * (1 - up)), 0, h - 1)
const columns = ({ w }: Screen, at: (u: number) => number) => Array.from({ length: w }, (_, x) => at(x / Math.max(1, w - 1)))
const line = (screen: Screen, ups: readonly number[], color: 'original' | 'ink' | 'dim') => screen.line(ups.map((up) => rowOf(screen, up)), color)
/** You, filled from the bottom up. */
function fill(screen: Screen, ups: readonly number[], shade: (x: number) => number) {
  ups.forEach((up, x) => {
    const h = clamp(up, 0, 1) * screen.h
    screen.box({ x, y: screen.h - h, w: 1, h }, 'you', shade(x))
  })
}

/** A voice's tone at any frequency, from meek's 24 bands. */
function toneAt(tone: readonly number[], freq: number): number {
  const at = clamp(Math.log2(freq / (CENTERS[0] ?? 1)) * 3, 0, tone.length - 1)
  const [a = -60, b = a] = [tone[Math.floor(at)], tone[Math.ceil(at)]]
  return a + (b - a) * (at % 1)
}

/** `fit` is core's: what is still missing, and what is left after that. */
export type ToneSeen = { orig: readonly number[]; yours: readonly number[]; floor: number; bands: Band[]; meek: readonly Band[]; fit: Fit | null }

/** What meek leaves, woven between the original's line and where yours comes to with meek's bands. What is still bare before a match is what they turn. */
function paintLeft(screen: Screen, seen: (tone: readonly number[], more: Band[]) => number[], { orig, yours, floor, fit }: ToneSeen) {
  if (!fit?.left || orig.length === 0 || yours.length === 0) return
  const { from, to } = fit.left
  // A band reaches a sixth of an octave past its middle.
  const [low, high] = [from ?? floor, Math.min(to ?? Infinity, fit.top_hz * 2 ** (1 / 6))]
  const [theirs, then] = [seen(orig, []), seen(yours, fit.bands)]
  then.forEach((up, x) => {
    const freq = freqAt(x, screen.w)
    if (freq < low || freq > high) return
    const [a, b] = [rowOf(screen, up), rowOf(screen, theirs[x] ?? up)]
    screen.box({ x, y: Math.min(a, b), w: 1, h: Math.abs(a - b) }, 'dim', 0.5)
  })
}

/** Both tones from low to high, and over them what the EQ does. Under `floor` the two differ because the singers do. */
export function tonePaint(tones: ToneSeen): Paint {
  const { orig, yours, floor, bands, meek } = tones
  return (screen) => {
    const { w, h } = screen
    const range = { top: Math.max(-30, ...orig) + 5, span: 44 }
    for (const freq of [100, 1000, 10000]) screen.column(across(freq, w), 'line')
    for (const gain of [-6, 0, 6]) screen.row(rowOf(screen, gainUp(gain)), 'line')
    const seen = (tone: readonly number[], more: Band[] = []) => columns(screen, (u) => upOf(range)(toneAt(tone, freqAt(u, 1)) + response(more, freqAt(u, 1))))
    if (yours.length > 0) fill(screen, seen(yours), (x) => (freqAt(x, w) < floor ? 0.2 : 0.55))
    paintLeft(screen, seen, tones)
    if (orig.length > 0) line(screen, seen(orig), 'original')
    // A cut goes on falling, so under the bottom its line runs out of the picture instead of along its edge.
    const does = columns(screen, (u) => gainUp(response(bands, freqAt(u, 1))))
    screen.line(does.map((up) => (up < 0 ? h : rowOf(screen, up))), 'ink')
    for (const { freq, gain } of meek) {
      const [x, y] = [Math.round(across(freq, w)), Math.round(h * (1 - gainUp(gain)))]
      for (const [dx, dy] of [[-2, -2], [-1, -2], [0, -2], [1, -2], [2, -2], [-2, 2], [-1, 2], [0, 2], [1, 2], [2, 2], [-2, -1], [-2, 0], [-2, 1], [2, -1], [2, 0], [2, 1]] as const) screen.dot(x + dx, y + dy, 'original')
    }
  }
}

/** The loudness a compressor's picture covers: what it hears, and room above for a threshold that does nothing. */
export function compRange(heard: Float32Array): Range {
  const zero = loud(heard)
  const top = Math.max(zero + 6, 0)
  return { top, span: top - zero + 42 }
}

export type Squeezed = { heard: Float32Array; cut: Float32Array; original: Float32Array; threshold: number; from: number; to: number }

/**
 * A few seconds of the song: what the compressor hears, you as it comes out, and what it turns down hanging from the
 * top. The original is set to your loudness, so that only how even the two are differs.
 */
export function compPaint({ heard, cut, original, threshold, from, to }: Squeezed): Paint {
  const out = heard.map((v, i) => v + (cut[i] ?? 0))
  const shift = loud(out) - loud(original)
  const range = compRange(heard)
  return (screen) => {
    const { w, h } = screen
    const at = (curve: Float32Array) => peaks(curve, w, from, to).map(upOf(range))
    fill(screen, at(out), () => 0.55)
    line(screen, at(heard), 'dim')
    line(screen, at(original.map((v) => v + shift)), 'original')
    peaks(cut.map((v) => -v), w, from, to).forEach((taken, x) => {
      if (taken > 0) screen.box({ x, y: 0, w: 1, h: Math.min(h, (taken / range.span) * h) }, 'ink', 0.8)
    })
    screen.row(rowOf(screen, upOf(range)(threshold)), 'ink', 4)
  }
}

/** How a voice fades after a word stops: how loud its tail is shortly after, and the seconds it takes to die. */
export type Tail = { level: number | null; decay: number }
/** A word is drawn this long, and a tail is read this long after it. */
export const WORD = 0.18
const READ = 0.2
export const TAILS: Range = { top: 3, span: 49 }

const fade = ({ level, decay }: Tail, after: number) => Math.min(0, Math.max(-900 * after, (level ?? -60) - (60 * (after - READ)) / decay))

export function tailPaint({ you, original, span }: { you: Tail; original: Tail; span: number }): Paint {
  return (screen) => {
    const { w, h } = screen
    for (const db of [-12, -24, -36]) screen.row(rowOf(screen, upOf(TAILS)(db)), 'line')
    const seen = (tail: Tail) => columns(screen, (u) => upOf(TAILS)(u * span < WORD ? 0 : fade(tail, u * span - WORD)))
    fill(screen, seen(you), () => 0.55)
    line(screen, seen(original), 'original')
    screen.box({ x: 0, y: h * (1 - upOf(TAILS)(0)), w: (WORD / span) * w, h: 2 }, 'ink')
  }
}

export const REPEATS: Range = { top: 4, span: 44 }
/** The seconds a picture of repeats is wide. */
export const ECHOES = 2

/** When each repeat of a delay comes, and how loud it is, while it can still be heard. */
function repeats({ ms, level, feedback }: Pick<Echo, 'ms' | 'level' | 'feedback'>) {
  if (level === null || level <= -40) return []
  const each = Array.from({ length: Math.ceil((ECHOES * 1000) / Math.max(20, ms)) }, (_, i) => ({ at: ((i + 1) * ms) / 1000, db: level + i * (feedback ?? -8) }))
  return each.filter(({ at, db }) => at < ECHOES && db > -40)
}

type Some = Pick<Echo, 'ms' | 'level' | 'feedback'> | null

export function echoPaint({ you, original }: { you: Some; original: Some }): Paint {
  return (screen) => {
    const { w, h } = screen
    const wide = Math.max(3, Math.round(0.03 * w))
    const bar = (at: number, db: number) => ({ x: Math.round((at / ECHOES) * w), y: rowOf(screen, upOf(REPEATS)(db)), w: wide })
    for (const db of [-12, -24, -36]) screen.row(rowOf(screen, upOf(REPEATS)(db)), 'line')
    const word = bar(0, 0)
    screen.box({ ...word, h: h - word.y }, 'ink')
    for (const { at, db } of you ? repeats(you) : []) {
      const one = bar(at, db)
      screen.box({ ...one, h: h - one.y }, 'you', 0.7)
    }
    for (const { at, db } of original ? repeats(original) : []) {
      const { x, y } = bar(at, db)
      screen.box({ x: x - 1, y, w: wide + 2, h: 1 }, 'original')
      for (const side of [x - 1, x + wide]) screen.box({ x: side, y, w: 1, h: h - y }, 'original')
    }
  }
}

/** Every line of the song, as loud as each voice sings it: you are filled, the original is the line over it. */
export function linesPaint({ phrases, seconds }: { phrases: readonly Phrase[]; seconds: number }): Paint {
  const range = { top: Math.max(-30, ...phrases.flatMap(({ orig, yours }) => [orig, yours])) + 6, span: 36 }
  return (screen) => {
    const { w, h } = screen
    for (const { start, end, orig, yours } of phrases) {
      const [x, wide] = [Math.round((start / seconds) * w), Math.max(2, Math.round(((end - start) / seconds) * w) - 1)]
      const y = rowOf(screen, upOf(range)(yours))
      screen.box({ x, y, w: wide, h: h - y }, 'you', 0.55)
      screen.box({ x, y: rowOf(screen, upOf(range)(orig)), w: wide, h: 2 }, 'original')
    }
  }
}
