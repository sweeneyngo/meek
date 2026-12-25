import { readOnly } from './api'
import { q, widthOf } from './daw'
import { type Desk, SILENT, UNITS, clean, cuts, isDoing } from './desk'
import { signed } from './format'
import { KNOBS, type KnobId, clamp, percent, scaleOf } from './knobs'
import { listed } from './line'
import { BANDS } from './graph'
import type { Rack, Setup } from './rack'
import type { Band, Unit } from './types'
import { redo } from './verdict'

/** What each unit is called as a block: the word you type for it, and the Japanese one for the same thing. */
export const BLOCKS: Record<Unit, { name: string; jp: string }> = {
  eq: { name: 'eq', jp: '音色' },
  comp: { name: 'comp', jp: '圧縮' },
  room: { name: 'verb', jp: '残響' },
  delay: { name: 'echo', jp: '遅延' },
  level: { name: 'fader', jp: '音量' },
}

/** Its name in full. */
export const TITLES: Record<Unit, string> = { eq: 'EQ', comp: 'Compressor', room: 'Reverb', delay: 'Delay', level: 'Level' }

/** One thing to set in a block, the way it is typed. */
export type Setting = {
  name: string
  takes: string
  /** What works. */
  range: string
  show: (d: Desk) => string
  /** The desk with this in it, or nothing when it can't be read or doesn't go that far. */
  read: (text: string, d: Desk) => Desk | null
  /** For a change that leaves no setting behind, such as one band more: what the line says after its name. */
  said?: (next: Desk, text: string) => string
}

const NUMBER = /^([+-]?\d*\.?\d+) ?(k?)(:1|hz|db|ms|s|%)?$/
/** `-24.6 dB`, `3.0:1` or `3.2k` as a number. With another unit than its own, it isn't one. */
function numberIn(text: string, unit: string): number | null {
  const [, digits, thousands, written = unit] = NUMBER.exec(text) ?? []
  if (digits === undefined || written !== unit || (thousands === 'k' && unit !== 'hz')) return null
  return Number(digits) * (thousands === 'k' ? 1000 : 1)
}

/** What is shown can be typed again, so a minus is the one on the keyboard. */
export const db = (v: number) => `${signed(v).replace('−', '-')} dB`
export const hz = (f: number) => (Math.round(f) < 1000 ? `${f.toFixed(0)} Hz` : `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`)
const sent = (v: number) => (v <= SILENT + 0.2 ? 'off' : db(v))

/** `from` is for a number that isn't typed the way meek counts it. */
type Typed = { name: string; unit: string; show: (v: number) => string; from?: (n: number) => number }
export const TYPED: Record<Exclude<KnobId, 'freq' | 'gain'>, Typed> = {
  threshold: { name: 'threshold', unit: 'dB', show: db },
  ratio: { name: 'ratio', unit: ':1', show: (v) => `${v.toFixed(1)}:1` },
  decay: { name: 'decay', unit: 's', show: (v) => `${v.toFixed(2)} s` },
  send: { name: 'send', unit: 'dB', show: sent },
  high_cut: { name: 'high-cut', unit: 'Hz', show: hz },
  low_cut: { name: 'low-cut', unit: 'Hz', show: hz },
  width: { name: 'width', unit: '%', show: (v) => `${(100 * v).toFixed(0)} %`, from: (n) => n / 100 },
  ms: { name: 'time', unit: 'ms', show: (v) => `${v.toFixed(0)} ms` },
  echo: { name: 'send', unit: 'dB', show: sent },
  feedback: { name: 'feedback', unit: '%', show: (v) => `${percent(v)} %`, from: (n) => 20 * Math.log10(n / 100) },
  level: { name: 'level', unit: 'dB', show: db },
}

/** A knob as something to type. `goal` is where meek would put it, which can be further than a fader usually goes. */
function knob(id: keyof typeof TYPED, goal: Desk): Setting {
  const { name, unit, show, from = (n: number) => n } = TYPED[id]
  const { get, set } = KNOBS[id]
  const { lo, hi } = scaleOf(id, get(goal, 0))
  function read(text: string, d: Desk): Desk | null {
    if (text === show(lo)) return set(d, lo, 0)
    const value = from(numberIn(text, unit.toLowerCase()) ?? NaN)
    const near = clamp(value, lo, hi)
    return Number.isFinite(value) && show(near) === show(value) ? set(d, near, 0) : null
  }
  return { name, takes: unit === ':1' ? '<ratio>' : `<${unit}>`, range: `${show(lo)} to ${show(hi)}`, show: (d) => show(get(d, 0)), read }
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
const FREQ = { lo: 79, hi: KNOBS.freq.scale.hi }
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

/** A band with what is typed in it. What isn't typed stays as it `was`. */
function readBand(text: string, was: Band): Band | null {
  const typed = wordsOf(text, was.kind)
  const f = only(typed.hz, 'hz', was.freq, FREQ)
  const g = only(typed.gain, 'db', was.gain, KNOBS.gain.scale)
  const width = only(typed.q, '', 1, Q)
  const isTooMuch = (['gain', 'q'] as const).some((what) => typed[what].length > 0 && !has(typed, what))
  if (typed.isNothing || isTooMuch || f === null || g === null || width === null) return null
  return clean({ ...was, kind: typed.kind, freq: f, gain: g, bw: typed.q.length > 0 ? widthOf(width, f) : was.bw })
}

/** `3.2k +2 q1.1` moves a band there. Any of the three, or a kind, only does that one. */
function band(i: number): Setting {
  const { gain } = KNOBS
  return {
    name: String(i + 1),
    takes: '<Hz> <dB>',
    range: `such as 3.2k +2 q1.1 or low cut 80, from ${hz(FREQ.lo)} to ${hz(FREQ.hi)} and ${db(gain.scale.lo)} to ${db(gain.scale.hi)}. Only a bell has a q, and a cut has no gain`,
    show: ({ eq }) => (eq[i] ? shownBand(eq[i]) : ''),
    read(text, d) {
      const was = d.eq[i]
      const next = was ? readBand(text, was) : null
      return next && { ...d, eq: d.eq.map((one, j) => (i === j ? next : one)) }
    },
  }
}

/** One band more, at the end: `eq + bell 3.2k +2 q1.1`. */
const ADD: Setting = {
  name: '+',
  takes: '<band>',
  range: `such as + bell 3.2k +2 q1.1 or + low cut 80, up to ${BANDS} bands`,
  show: () => '',
  read(text, d) {
    const next = d.eq.length < BANDS ? readBand(text, { kind: 'bell', freq: Number.NaN, gain: 0, bw: 1 }) : null
    return next && Number.isFinite(next.freq) ? { ...d, eq: [...d.eq, next] } : null
  },
  said: ({ eq }) => eq.slice(-1).map(shownBand).join(''),
}

/** One band less: `eq - 2`. There is always one left. */
const drop = (bands: number): Setting => ({
  name: '-',
  takes: '<band>',
  range: `takes out a band from 1 to ${bands}, as long as one is left`,
  show: () => '',
  read(text, d) {
    const at = Number(text) - 1
    return d.eq.length > 1 && d.eq[at] ? { ...d, eq: d.eq.filter((_, j) => j !== at) } : null
  },
  said: (_, text) => text,
})

/** The volume moves are on or off as a whole. */
const MOVES: Setting = {
  name: 'moves',
  takes: '<on>',
  range: 'on or off',
  show: ({ riding }) => (riding ? 'on' : 'off'),
  read: (text, d) => (text === 'on' || text === 'off' ? { ...d, riding: text === 'on' } : null),
}

export const KNOBS_IN: Record<Exclude<Unit, 'eq'>, (keyof typeof TYPED)[]> = {
  comp: ['threshold', 'ratio'],
  room: ['decay', 'send', 'high_cut', 'low_cut', 'width'],
  delay: ['ms', 'echo', 'feedback'],
  level: ['level'],
}

/** Everything there is to set in a block. `goal` is where meek would put it all. */
export function settingsOf(unit: Unit, desk: Desk, goal: Desk): Setting[] {
  if (unit === 'eq') return [...desk.eq.map((_, i) => band(i)), ADD, drop(desk.eq.length)]
  const knobs = KNOBS_IN[unit].map((id) => knob(id, goal))
  return unit === 'level' && (desk.riding || goal.riding) ? [...knobs, MOVES] : knobs
}

const bandsIn = (desk: Desk) => desk.eq.filter(isDoing).length
const counted = (bands: number) => (bands === 1 ? '1 band' : `${bands} bands`)
/** From how many bands to how many. A flat one counts for nothing on the block, so then it is how many there are. */
function countsFrom(a: Desk, b: Desk): string {
  const [was, is] = [MAIN.eq(a), MAIN.eq(b)]
  return was === is ? `${counted(a.eq.length)} → ${counted(b.eq.length)}` : `${was} → ${is}`
}
/** The one setting people ask about first. */
export const MAIN: Record<Unit, (d: Desk) => string> = {
  eq: (d) => counted(bandsIn(d)),
  comp: (d) => TYPED.ratio.show(d.comp.ratio),
  room: (d) => TYPED.decay.show(d.room.decay),
  delay: (d) => TYPED.ms.show(d.delay.ms),
  level: (d) => db(d.level),
}

/** Whether this changes anything. What leaves no setting behind, such as one band more, always does. */
export const isNew = ({ said, show }: Setting, from: Desk, to: Desk) => said !== undefined || show(from) !== show(to)

/** Where a setting was when this step began, and where it is. */
export function wentTo({ show, said }: Setting, from: Desk, to: Desk, text: string): string {
  if (said) return said(to, text)
  const [was, is] = [show(from), show(to)]
  return was === is ? is : `${was} → ${is}`
}

/** One setting that is different from one setup to another. Without `was` it is new, and without `is` it goes. */
export type Change = { name: string; was: string; is: string }
/** What is different in one block. Bands that only one of the two has are listed too. */
export function changesIn(unit: Unit, a: Desk, b: Desk): Change[] {
  const longer = a.eq.length > b.eq.length ? a : b
  const all = unit === 'eq' ? longer.eq.map((_, i) => band(i)) : settingsOf(unit, b, a)
  return all.map(({ name, show }) => ({ name, was: show(a), is: show(b) })).filter(({ was, is }) => was !== is)
}

/** What is different from one setup to another, the way it is typed: `comp ratio 4.0:1 → 3.0:1`. */
export function changesFrom(a: Setup, b: Setup, units: readonly Unit[] = UNITS): string[] {
  const isTouched = (unit: Unit) => a.live.has(unit) || b.live.has(unit)
  return units.flatMap((unit) => {
    const { name } = BLOCKS[unit]
    const power = a.out.has(unit) === b.out.has(unit) ? [] : [`${name} ${b.out.has(unit) ? 'off' : 'on'}`]
    if (!isTouched(unit)) return power
    if (unit === 'eq' && a.desk.eq.length !== b.desk.eq.length) return [...power, `${name} ${countsFrom(a.desk, b.desk)}`]
    return [...power, ...changesIn(unit, a.desk, b.desk).map((one) => `${name} ${one.name} ${one.was} → ${one.is}`)]
  })
}

/** What only you can put right, in your project: your vocal already has too much of it, or only one part is off. */
export const forYou = ({ stuck, words }: Pick<Rack, 'stuck' | 'words'>, unit: Unit) => (stuck(unit) ? redo(unit, words.value[unit], !readOnly) : undefined)

/** Why a match wouldn't set a block, and what to do instead. */
export function whyNot(rack: Rack, unit: Unit): string {
  const { name } = BLOCKS[unit]
  if (rack.out.value.has(unit)) return `${name} is off, so switch it on first`
  return forYou(rack, unit) ?? (rack.known(unit) ? `${name} is as close as it gets` : `meek can’t tell, so set ${name} by ear`)
}

/** What a match has changed, and which of its blocks are left to you. The first word is no block, or the line could not be typed again. */
export function cameOf(before: Setup, { now, units, words, out, known }: Rack, { one, isStopped }: { one?: Unit | undefined; isStopped: boolean }): string {
  const changes = changesFrom(before, now(), one && [one])
  const set = changes.length > 0 ? `set ${listed(changes)}` : 'nothing left to set'
  if (isStopped) return changes.length > 0 ? `stopped, ${set}` : 'stopped'
  const left = units
    .filter((unit) => !out.value.has(unit) && (one ?? unit) === unit)
    .flatMap((unit) => {
      if (!known(unit)) return [`set ${BLOCKS[unit].name} by ear`]
      return words.value[unit].status === 'fix' ? [`${BLOCKS[unit].name} is still ${words.value[unit].word.toLowerCase()}`] : []
    })
  return [set, ...left].join(', ')
}
