/** One band of an EQ: what each kind of band can have, and how a band is typed. */
import type { Band } from '../types'
import type { Scale } from './kind'
import { db, hz, numberIn } from './typing'

/** As many as an EQ can have. */
export const BANDS = 4
export const FLAT: Band = { kind: 'bell', freq: 3000, gain: 0, bw: 1 }

/** How far its knobs go. */
export const FREQ: Scale = { lo: 80, hi: 18000, log: true }
export const GAIN: Scale = { lo: -15, hi: 15 }

/** A cut takes everything past its frequency away, and has no gain and no width. */
export const cuts = (kind: Band['kind']) => kind === 'low cut' || kind === 'high cut'
/** A band without what its kind can't have. A gain that a cut kept would come back unseen with the next bell. */
export const clean = (b: Band): Band => (cuts(b.kind) ? { ...b, gain: 0, bw: 1 } : b)
/** The band where it changes nothing. A cut always does something, so it becomes a bell. */
export const flat = (b: Band): Band => ({ ...b, kind: cuts(b.kind) ? 'bell' : b.kind, gain: 0 })
/** Whether a band changes anything that can be heard. */
export const isDoing = (b: Band) => cuts(b.kind) || Math.abs(b.gain) >= 0.05

/** A bell's width in octaves from its Q, the other way round from `q`. */
export function widthOf(value: number, freq: number): number {
  const w = (2 * Math.PI * freq) / 48000
  return (2 * Math.asinh(1 / (2 * value)) * Math.sin(w)) / (Math.LN2 * w)
}

/** Bell widths: octaves in REAPER, a Q elsewhere. FabFilter counts its Q from a wider bell than the others. */
export function q({ freq, bw, kind }: Band, times: number): number {
  if (kind !== 'bell') return times * Math.SQRT1_2
  const w = (2 * Math.PI * freq) / 48000
  return times / (2 * Math.sinh(((Math.LN2 / 2) * bw * w) / Math.sin(w)))
}

const isGain = (word: string) => /^[+-]|db$/.test(word)
/** The one number among these words, or how it `was` where there is none. */
function only(words: readonly string[], unit: string, was: number, { lo, hi }: { lo: number; hi: number }): number | null {
  const [first, ...more] = words
  if (first === undefined) return was
  const n = numberIn(first, unit)
  return more.length === 0 && n !== null && n >= lo && n <= hi ? n : null
}

export const KINDS: Band['kind'][] = ['bell', 'low shelf', 'high shelf', 'low cut', 'high cut']
/** What can be typed for a band. meek's lowest one is under what the knob reaches. */
const TYPED_FREQ = { lo: 79, hi: FREQ.hi }
const Q = { lo: 0.1, hi: 20 }

/** Every band has a frequency. A cut has no gain, and only a bell has a Q. */
export const has = ({ kind }: Pick<Band, 'kind'>, what: 'freq' | 'gain' | 'q') => what === 'freq' || (what === 'gain' ? !cuts(kind) : kind === 'bell')

/** What each number of a band reads as, in the order it is typed. A bell doesn't say its kind. */
export const bandWords = (b: Band) => ({
  kind: b.kind === 'bell' ? '' : b.kind,
  freq: hz(b.freq),
  gain: has(b, 'gain') ? db(b.gain) : '',
  q: has(b, 'q') ? `q${q(b, 1).toFixed(2)}` : '',
})
export const shownBand = (b: Band) => Object.values(bandWords(b)).filter(Boolean).join(' ')

const isWidth = (word: string) => word.startsWith('q')

/** The kind a band `was` or is to be, and the numbers typed for it. The reverb's cuts are typed `low-cut`, so a band's can be too. */
function wordsOf(typed: string, was: Band['kind']) {
  const text = typed.replace(/\b(low|high)-cut\b/, '$1 cut')
  const named = KINDS.find((one) => text.includes(one))
  const words = text.replace(named ?? '', '').replace(/ (?=k?hz|db)/g, '').replace(/\bq /, 'q').split(' ').filter(Boolean)
  const [gains, widths] = [words.filter(isGain), words.filter(isWidth)]
  // Only a bell is typed with a Q.
  const kind = named ?? (widths.length > 0 ? 'bell' : was)
  return {
    isNothing: words.length === 0 && named === undefined,
    kind,
    hz: words.filter((word) => !isGain(word) && !isWidth(word)),
    gain: gains,
    q: widths.map((word) => word.slice(1)),
  }
}

export const BAND_RANGE = `from ${hz(TYPED_FREQ.lo)} to ${hz(TYPED_FREQ.hi)} and ${db(GAIN.lo)} to ${db(GAIN.hi)}`

/** A band with what is typed in it. What isn't typed stays as it `was`. */
export function readBand(text: string, was: Band): Band | null {
  const typed = wordsOf(text, was.kind)
  const f = only(typed.hz, 'hz', was.freq, TYPED_FREQ)
  const g = only(typed.gain, 'db', was.gain, GAIN)
  const width = only(typed.q, '', 1, Q)
  const isTooMuch = (['gain', 'q'] as const).some((what) => typed[what].length > 0 && !has(typed, what))
  if (typed.isNothing || isTooMuch || f === null || g === null || width === null) return null
  return clean({ ...was, kind: typed.kind, freq: f, gain: g, bw: typed.q.length > 0 ? widthOf(width, f) : was.bw })
}
