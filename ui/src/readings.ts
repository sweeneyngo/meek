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
const value = (key: string, v: Num, unit: Unit) => (isNone(key, v) ? 'none' : num(v, DIGITS[unit]))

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
  const status = fit.bands.length === 0 ? 'ok' : 'fix'
  return { label: 'tone', yours: num(fit.before), theirs: '', unit: 'dB', lean: clamp(fit.before / TONE_FULL, 0, 1), status }
}

/** The highs and the lows of the reverb are one reading. The one that is off shows, the highs first. */
function reverbTone(r: Report): Reading {
  const both = [
    { key: 'tail_highs', label: 'reverb highs' },
    { key: 'tail_lows', label: 'reverb lows' },
  ] as const
  const first = (status: Status) => both.find(({ key }) => row(r, key)?.status === status)
  const { key, label } = first('fix') ?? first('unknown') ?? both[0]
  const read = plain(r, label, key)
  return read.status === 'unknown' ? ear('reverb tone', 'dB') : read
}

type Part = { label: string; unit: Unit; of: (e: Echo) => Num }
const TIME: Part = { label: 'delay', unit: 'ms', of: (e) => e.ms }
const AMOUNT: Part = { label: 'delay level', unit: 'dB', of: (e) => e.level }
const FEEDBACK: Part = { label: 'feedback', unit: 'dB', of: (e) => e.feedback }

/** All the way to one side when only one of the two has an echo, and nowhere when neither has. */
function echoLean(orig: Echo | null, yours: Echo | null, { unit, of }: Part): number {
  if (orig === null || yours === null) return Number(orig === null) - Number(yours === null)
  const [a, b] = [of(yours), of(orig)]
  return a === null || b === null ? 0 : clamp((a - b) / (unit === 'ms' ? orig.ms : ECHO_FULL), -1, 1)
}

/** An echo is three numbers. The time shows, unless it reads the same for both and core still hears a difference. */
function delay(r: Report): Reading {
  const { status, orig, yours } = r.delay
  if (status === 'unknown') return ear('delay', 'ms')
  const differs = ({ unit, of }: Part) => orig !== null && yours !== null && num(of(orig), DIGITS[unit]) !== num(of(yours), DIGITS[unit])
  const part = (status === 'fix' ? [TIME, AMOUNT, FEEDBACK].find(differs) : undefined) ?? TIME
  const shown = (e: Echo | null) => (e === null ? 'none' : num(part.of(e), DIGITS[part.unit]))
  return { label: part.label, yours: shown(yours), theirs: shown(orig), unit: part.unit, lean: echoLean(orig, yours, part), status }
}

/** Close enough is what the fader's word goes by: no line and no part that sticks out. */
function swing(r: Report): Reading {
  const read = plain(r, 'swing', 'spread')
  if (read.status === 'unknown') return read
  const sticksOut = r.rides.length > 0 || r.sections.some((s) => s.status === 'fix')
  return sticksOut ? { ...read, status: 'fix', apart: 'a line or a part sticks out' } : { ...read, status: 'ok' }
}

/** All twelve from docs/guides/ears.md, in the order the chain takes: tone, dynamics, space, level. */
export const readings = (r: Report): Reading[] => [
  tone(r),
  plain(r, 'presence', 'presence_p10'),
  plain(r, 'esses', 'sib_peak'),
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

/** A row as one sentence, for a screen reader. */
export function said({ label, yours, theirs, unit, status, apart }: Reading): string {
  if (status === 'unknown') return `${label}: meek can’t tell, so go by ear`
  const of = (v: string) => (v === 'none' || v === DASH ? 'none' : `${v} ${unit}`)
  const what = theirs === '' ? `${of(yours)} from the original` : `you ${of(yours)}, original ${of(theirs)}`
  const how = status === 'ok' ? ['close enough'] : [apart, 'not close enough']
  return [`${label}: ${what}`, ...how].filter(Boolean).join(', ')
}
