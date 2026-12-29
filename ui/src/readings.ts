import { DASH, num } from './format'
import { clamp } from './knobs'
import type { Echo, Num, Report, Row, Status } from './types'
import { FLOOR } from './verdict'

export type Unit = 'dB' | 's' | 'ms'

/** One thing meek hears, yours beside the original's, as it is shown. */
export type Reading = {
  label: string
  yours: string
  /** Empty when the reading is only how far apart the two are. */
  theirs: string
  unit: Unit
  /** Which way you are off and how far, from -1 to 1. Null when there is nothing to draw. */
  lean: number | null
  /** As core has it: `ok` is close enough, `unknown` that meek can't tell. */
  status: Status
  /** How far apart, in words, where that is one number. */
  apart?: string
  /** What sticks out, where that is why it is off and no two numbers show it. */
  sticks?: string
  /** It still differs, and meek leaves that on purpose: it may be your voice. */
  isLeft?: true
}

const DIGITS: Record<Unit, number> = { dB: 1, s: 2, ms: 0 }
/** A bar reaches its end at this many times what would be close enough, so that it says the same in every row. */
const FULL = 6
/** Tone and echoes come with no such number. This many dB apart fills their bar. */
const TONE_FULL = 6
const ECHO_FULL = 24
/** Readings that stand at core's floor when there is no reverb, or nothing at the sides. */
const FLOORED = new Set(['tail_early', 'tail_width', 'width'])

/** What meek can't tell has no number, so that none of them looks sure. */
const ear = (label: string, unit: Unit): Reading => ({ label, yours: '', theirs: '', unit, lean: null, status: 'unknown' })

const row = (r: Report, key: string): Row | undefined => [...r.dynamics, ...r.space].find((x) => x.key === key)

/** Yours as core compares it: the original's and how far off you are. */
const compared = ({ orig, yours, diff }: Row): Num => (orig === null || diff === null ? yours : orig + diff)

/** Where core has its floor, there is nothing to put a number on. */
const isNone = (key: string, v: Num) => FLOORED.has(key) && v !== null && v < FLOOR
/** With the digits of its unit, and no minus before nothing. */
const fixed = (v: Num, unit: Unit) => num(v, DIGITS[unit]).replace(/^−(?=[0.]+$)/, '')
const value = (key: string, v: Num, unit: Unit) => (isNone(key, v) ? 'none' : fixed(v, unit))

/** How far apart the two are, in words. Not where one of them is nothing. */
function apartBy(key: string, x: Row, unit: Unit): { apart?: string } {
  if (x.diff === null || isNone(key, compared(x)) || isNone(key, x.orig)) return {}
  return { apart: `${num(Math.abs(x.diff), DIGITS[unit])} ${unit} ${x.diff < 0 ? 'under' : 'over'}` }
}

/** A row of core's. */
function plain(r: Report, label: string, key: string, unit: Unit = 'dB'): Reading {
  const x = row(r, key)
  if (!x || x.status === 'unknown') return ear(label, unit)
  const lean = x.diff === null ? null : clamp(x.diff / (FULL * x.tol), -1, 1)
  const [yours, theirs] = [value(key, compared(x), unit), value(key, x.orig, unit)]
  return { label, yours, theirs, unit, lean, status: x.status, ...apartBy(key, x, unit) }
}

/** The one reading that is a whole curve, so all there is to show is how far yours is from the original's. */
function tone(r: Report): Reading {
  const fit = r.tone.fit
  if (fit === null) return ear('tone', 'dB')
  const isSet = fit.bands.length === 0
  const left = isSet && fit.left ? { isLeft: true as const } : {}
  return { label: 'tone', yours: fixed(fit.before, 'dB'), theirs: '', unit: 'dB', lean: clamp(fit.before / TONE_FULL, 0, 1), status: isSet ? 'ok' : 'fix', ...left }
}

/** Presence or esses: the tone at its worst moments. While the tone differs, core asks for neither, however far off they are. */
function moments(r: Report, label: string, key: string): Reading {
  const [read, x] = [plain(r, label, key), row(r, key)]
  return x?.status === 'ok' && Math.abs(x.diff ?? 0) >= x.tol ? { ...read, isLeft: true } : read
}

/** The highs and the lows of the reverb are one reading. The one further off shows, else one meek can't tell, else the highs. */
function reverbTone(r: Report): Reading {
  const rank = ({ key }: { key: string }) => {
    const x = row(r, key)
    if (x?.status === 'fix') return 1 + Math.abs((x.diff ?? 0) / x.tol)
    return x?.status === 'unknown' ? 1 : 0
  }
  const highs = { key: 'tail_highs', label: 'reverb highs' }
  const lows = { key: 'tail_lows', label: 'reverb lows' }
  const { key, label } = rank(lows) > rank(highs) ? lows : highs
  const read = plain(r, label, key)
  return read.status === 'unknown' ? ear('reverb tone', 'dB') : read
}

type OfEcho = { label: string; unit: Unit; of: (e: Echo) => Num }
const ECHO: Record<NonNullable<Report['delay']['off']>, OfEcho> = {
  time: { label: 'delay', unit: 'ms', of: (e) => e.ms },
  level: { label: 'delay level', unit: 'dB', of: (e) => e.level },
  feedback: { label: 'feedback', unit: 'dB', of: (e) => e.feedback },
}

/** All the way to one side when only one of the two has an echo, and nowhere when neither has. */
function echoLean(orig: Echo | null, yours: Echo | null, { unit, of }: OfEcho): number {
  if (orig === null || yours === null) return Number(orig === null) - Number(yours === null)
  const [a, b] = [of(yours), of(orig)]
  return a === null || b === null ? 0 : clamp((a - b) / (unit === 'ms' ? orig.ms : ECHO_FULL), -1, 1)
}

/** An echo is three numbers. The one core says is off shows, else the time. */
function delay(r: Report): Reading {
  const { status, orig, yours, off } = r.delay
  if (status === 'unknown') return ear('delay', 'ms')
  const part = ECHO[off ?? 'time']
  const shown = (e: Echo | null) => (e === null ? 'none' : fixed(part.of(e), part.unit))
  return { label: part.label, yours: shown(yours), theirs: shown(orig), unit: part.unit, lean: echoLean(orig, yours, part), status }
}

function sticking(r: Report): string | null {
  if (r.rides.length > 0) return 'a line'
  return r.sections.some((s) => s.status === 'fix') ? 'a part' : null
}

/** Close enough is what the fader's word goes by: no line and no part that sticks out. */
function swing(r: Report): Reading {
  const read = plain(r, 'swing', 'spread')
  if (read.status === 'unknown') return read
  const sticks = sticking(r)
  return sticks === null ? { ...read, status: 'ok' } : { ...read, status: 'fix', sticks }
}

/** All twelve from tests/contracts/ears.txt, in the order the chain takes: tone, dynamics, space, level. */
export const readings = (r: Report): Reading[] => [
  tone(r),
  moments(r, 'presence', 'presence_p10'),
  moments(r, 'esses', 'sib_peak'),
  plain(r, 'evenness', 'micro'),
  plain(r, 'reverb', 'tail_early'),
  plain(r, 'decay', 'tail_rt60', 's'),
  reverbTone(r),
  plain(r, 'reverb width', 'tail_width'),
  delay(r),
  plain(r, 'width', 'width'),
  plain(r, 'level', 'level'),
  swing(r),
]

/** What to say of what meek leaves. Why it does is said once, over the open EQ, or two places could give two reasons. */
export const LEFT = 'left as it is'

/** A row as one sentence, for a screen reader. */
export function said({ label, yours, theirs, unit, status, apart, sticks, isLeft }: Reading): string {
  if (status === 'unknown') return `${label}: meek can’t tell, so go by ear`
  const of = (v: string) => (v === 'none' || v === DASH ? 'none' : `${v} ${unit}`)
  const what = theirs === '' ? `${of(yours)} from the original` : `you ${of(yours)}, original ${of(theirs)}`
  const why = sticks === undefined ? apart : `${sticks} sticks out`
  const fine = isLeft ? [apart, LEFT] : ['close enough']
  const how = status === 'ok' ? fine : [why, 'not close enough']
  return [`${label}: ${what}`, ...how].filter(Boolean).join(', ')
}
