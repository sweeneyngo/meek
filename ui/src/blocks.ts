import { type Desk, SILENT, UNITS, settingsFrom } from './desk'
import { signed } from './format'
import { KNOBS, type KnobId, clamp, percent, scaleOf } from './knobs'
import { listed } from './line'
import type { Rack, Setup } from './rack'
import type { Unit } from './types'

/** What each unit is called as a block: the word you type for it, and the Japanese one for the same thing. */
export const BLOCKS: Record<Unit, { name: string; jp: string }> = {
  eq: { name: 'eq', jp: '音色' },
  comp: { name: 'comp', jp: '圧縮' },
  room: { name: 'verb', jp: '残響' },
  delay: { name: 'echo', jp: '遅延' },
  level: { name: 'fader', jp: '音量' },
}

/** One thing to set in a block, the way it is typed. */
export type Setting = {
  name: string
  takes: string
  /** What works. */
  range: string
  show: (d: Desk) => string
  /** The desk with this in it, or nothing when it can't be read or doesn't go that far. */
  read: (text: string, d: Desk) => Desk | null
}

const NUMBER = /^([+-]?\d*\.?\d+) ?(k?)(:1|hz|db|ms|s|%)?$/
/** `-24.6 dB`, `3.0:1` or `3.2k` as a number. With another unit than its own, it isn't one. */
function numberIn(text: string, unit: string): number | null {
  const [, digits, thousands, written = unit] = NUMBER.exec(text) ?? []
  if (digits === undefined || written !== unit || (thousands === 'k' && unit !== 'hz')) return null
  return Number(digits) * (thousands === 'k' ? 1000 : 1)
}

/** What is shown can be typed again, so a minus is the one on the keyboard. */
const db = (v: number) => `${signed(v).replace('−', '-')} dB`
const hz = (f: number) => (f < 1000 ? `${f.toFixed(0)} Hz` : `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`)
const sent = (v: number) => (v <= SILENT + 0.2 ? 'off' : db(v))

/** `from` is for a number that isn't typed the way meek counts it. */
type Typed = { name: string; unit: string; show: (v: number) => string; from?: (n: number) => number }
const TYPED: Record<Exclude<KnobId, 'freq' | 'gain'>, Typed> = {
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

/** `3.2k +2` moves a band there. `3.2k` or `+2` only does the one. */
function band(i: number): Setting {
  const { freq, gain } = KNOBS
  return {
    name: String(i + 1),
    takes: '<Hz> <dB>',
    range: `such as 3.2k +2, from ${hz(freq.scale.lo)} to ${hz(freq.scale.hi)} and ${db(gain.scale.lo)} to ${db(gain.scale.hi)}`,
    show: (d) => `${hz(freq.get(d, i))} ${db(gain.get(d, i))}`,
    read(text, d) {
      const words = text.replace(/ (?=k?hz|db)/g, '').split(' ').filter(Boolean)
      const f = only(words.filter((word) => !isGain(word)), 'hz', freq.get(d, i), freq.scale)
      const g = only(words.filter(isGain), 'db', gain.get(d, i), gain.scale)
      return words.length === 0 || f === null || g === null ? null : gain.set(freq.set(d, f, i), g, i)
    },
  }
}

/** The volume moves are on or off as a whole. */
const MOVES: Setting = {
  name: 'moves',
  takes: '<on>',
  range: 'on or off',
  show: ({ riding }) => (riding ? 'on' : 'off'),
  read: (text, d) => (text === 'on' || text === 'off' ? { ...d, riding: text === 'on' } : null),
}

const KNOBS_IN: Record<Exclude<Unit, 'eq'>, (keyof typeof TYPED)[]> = {
  comp: ['threshold', 'ratio'],
  room: ['decay', 'send', 'high_cut', 'low_cut', 'width'],
  delay: ['ms', 'echo', 'feedback'],
  level: ['level'],
}

/** Everything there is to set in a block. `goal` is where meek would put it all. */
export function settingsOf(unit: Unit, desk: Desk, goal: Desk): Setting[] {
  if (unit === 'eq') return desk.eq.map((_, i) => band(i))
  const knobs = KNOBS_IN[unit].map((id) => knob(id, goal))
  return unit === 'level' && (desk.riding || goal.riding) ? [...knobs, MOVES] : knobs
}

const bandsIn = (desk: Desk) => settingsFrom((u) => (u === 'eq' ? desk : null), []).eq.length
/** The one setting people ask about first. */
export const MAIN: Record<Unit, (d: Desk) => string> = {
  eq: (d) => (bandsIn(d) === 1 ? '1 band' : `${bandsIn(d)} bands`),
  comp: (d) => TYPED.ratio.show(d.comp.ratio),
  room: (d) => TYPED.decay.show(d.room.decay),
  delay: (d) => TYPED.ms.show(d.delay.ms),
  level: (d) => db(d.level),
}

/** What is different from one setup to another, the way it is typed: `comp ratio 4.0:1 → 3.0:1`. */
export function changesFrom(a: Setup, b: Setup): string[] {
  const isTouched = (unit: Unit) => a.live.has(unit) || b.live.has(unit)
  return UNITS.flatMap((unit) => {
    const { name } = BLOCKS[unit]
    const power = a.out.has(unit) === b.out.has(unit) ? [] : [`${name} ${b.out.has(unit) ? 'off' : 'on'}`]
    if (!isTouched(unit)) return power
    if (unit === 'eq' && a.desk.eq.length !== b.desk.eq.length) return [...power, `${name} ${MAIN.eq(a.desk)} → ${MAIN.eq(b.desk)}`]
    const moved = settingsOf(unit, b.desk, a.desk).map((one) => ({ one: one.name, was: one.show(a.desk), is: one.show(b.desk) }))
    return [...power, ...moved.filter(({ was, is }) => was !== is).map(({ one, was, is }) => `${name} ${one} ${was} → ${is}`)]
  })
}

/** Why a match wouldn't set a block, and what to do instead. */
export function whyNot({ out, known, words }: Rack, unit: Unit): string {
  const { name } = BLOCKS[unit]
  if (out.value.has(unit)) return `${name} is off, so switch it on first`
  const { song, ask } = words.value[unit]
  if (song && ask !== undefined) return ask
  return known(unit) ? `${name} is as close as it gets` : `meek can’t tell, so set ${name} by ear`
}

/** What a match has changed, and which of its blocks are left to you. The first word is no block, or the line could not be typed again. */
export function cameOf(before: Setup, { now, units, words, out, known }: Rack, { one, isStopped }: { one?: Unit | undefined; isStopped: boolean }): string {
  const changes = changesFrom(before, now())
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
