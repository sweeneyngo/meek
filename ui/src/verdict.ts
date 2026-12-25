import { num } from './format'
import type { Echo, Report, Row, Status, Unit } from './types'

/**
 * How one unit compares with the original: a word for its lamp. `near` is off by little. `ask` is what to do in the
 * project when nothing here can help.
 */
export type Verdict = { status: Status; word: string; near?: boolean; ask?: string }

const MATCH: Verdict = { status: 'ok', word: 'Match' }
const EAR: Verdict = { status: 'unknown', word: 'By ear' }
export const FLOOR = -59.5

const row = (r: Report, key: string): Row | undefined => [...r.dynamics, ...r.space].find((x) => x.key === key)

const yours = (r: Report, key: string) => row(r, key)?.yours ?? 0
const gap = (r: Report, key: string) => row(r, key)?.diff ?? 0

const near = (x: Row) => x.status !== 'fix' || Math.abs(x.diff ?? 0) < 2 * x.tol

/** `[under, over]` for a reading that is off; null when it isn't. */
function off(r: Report, key: string, [under, over]: [string, string]): string | null {
  const x = row(r, key)
  if (x?.status !== 'fix' || x.diff === null) return null
  return x.diff < 0 ? under : over
}

const REGIONS: { from: number; words: [string, string] }[] = [
  { from: 4000, words: ['Dull', 'Harsh'] },
  { from: 900, words: ['Hollow', 'Honky'] },
  { from: 0, words: ['Thin', 'Muddy'] },
]

/** Names the part of the spectrum that is furthest from the original's. */
function eq(r: Report): Verdict {
  const fit = r.tone.fit
  if (fit === null) return EAR
  if (fit.bands.length === 0) return MATCH
  const parts = REGIONS.map(({ from, words }, i) => {
    const to = REGIONS[i - 1]?.from ?? Infinity
    const gaps = fit.by_band.filter(([f]) => f >= from && f < to).map(([, db]) => db)
    const mean = gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0
    return { mean, word: mean < 0 ? words[0] : words[1] }
  })
  const worst = parts.reduce((a, b) => (Math.abs(b.mean) > Math.abs(a.mean) ? b : a))
  return { status: 'fix', word: worst.word, near: fit.bands.every((b) => Math.abs(b.gain) < 3) }
}

function comp(r: Report): Verdict {
  const word = off(r, 'micro', ['Squashed', 'Uneven'])
  if (word === null) return row(r, 'micro')?.status === 'unknown' ? EAR : MATCH
  return { status: 'fix', word, near: r.dynamics.filter((x) => x.key === 'micro').every(near) }
}

const TAILS: [string, [string, string]][] = [
  ['tail_early', ['Too dry', 'Too wet']],
  ['tail_rt60', ['Too short', 'Too long']],
  ['tail_highs', ['Too dark', 'Too bright']],
  ['tail_lows', ['Too thin', 'Too muddy']],
  ['tail_width', ['Too narrow', 'Too wide']],
  ['width', ['Too narrow', 'Too wide']],
]

/** Whether you have no reverb at all where the original has some, or may have some. */
const dry = (r: Report) => row(r, 'tail_early')?.status !== 'ok' && yours(r, 'tail_early') < FLOOR

function less(key: string, word: string, db: number): string {
  if (word === 'Too wet') return `Turn the reverb in your project down about ${num(db, 0)} dB`
  return `Your ${key === 'width' ? 'voice' : 'reverb'} is ${word.toLowerCase()}. Change it in your project`
}

function room(r: Report): Verdict {
  const [wrong] = TAILS.flatMap(([key, words]) => {
    const word = off(r, key, words)
    return word === null ? [] : [{ word, by: gap(r, key), key }]
  })
  if (!wrong) return row(r, 'tail_early')?.status === 'unknown' ? EAR : MATCH
  if (dry(r) && wrong.by < 0) return { status: 'fix', word: 'Dry' }
  return { status: 'fix', word: wrong.word, near: r.space.every(near), ask: less(wrong.key, wrong.word, wrong.by) }
}

const apart = (a: number | null, b: number | null) => Math.abs((a ?? 0) - (b ?? 0))

/** Whether two echoes would pass for each other: the same time, and about as loud and as many. */
const alike = (a: Echo, b: Echo) => Math.abs(a.ms / b.ms - 1) <= 0.05 && apart(a.level, b.level) < 8 && apart(a.feedback, b.feedback) < 6

function delay(r: Report): Verdict {
  const { status, orig, yours: mine } = r.delay
  if (status === 'ok') return MATCH
  if (status === 'unknown') return EAR
  if (orig === null) return { status, word: 'Not in the original' }
  return mine === null ? { status, word: 'Missing' } : { status, word: 'Different', near: alike(orig, mine) }
}

function level(r: Report): Verdict {
  const jumps = [...r.rides.map((x) => x.db), ...r.sections.filter((s) => s.status === 'fix').map((s) => s.diff ?? 0)]
  const word = off(r, 'level', ['Too quiet', 'Too loud']) ?? (jumps.length > 0 ? 'Jumps around' : null)
  if (word === null) return MATCH
  return { status: 'fix', word, near: r.dynamics.filter((x) => x.key === 'level').every(near) && jumps.every((db) => Math.abs(db) < 3) }
}

const JUDGES: Record<Unit, (r: Report) => Verdict> = { eq, comp, room, delay, level }

export const judge = (r: Report, unit: Unit): Verdict => JUDGES[unit](r)

/** What a unit is there to add. Anything else a unit can be is too much, or the wrong kind. */
const LACKS = new Set(['Uneven', 'Dry', 'Missing'])
const over = (v: Verdict) => v.status === 'fix' && !LACKS.has(v.word)

/** Whether what is wrong `now` came with the render, which says `own` by itself. */
export const inRender = (own: Verdict, now: Verdict) => over(own) && over(now)

/** What to do about a unit that already has too much, which nothing added here can take away. */
export function redo(unit: Unit, v: Verdict, drop: boolean): string {
  const what: Record<Unit, string> = {
    eq: 'Ease the EQ in your project',
    comp: 'Use less compression or reverb in your project',
    room: 'Change the reverb in your project',
    delay: 'Turn the delay in your project off',
    level: 'Even out the volume in your project',
  }
  return `${v.ask ?? what[unit]}${drop ? ', then drop a new render' : ''}.`
}

/** What to know about a song whose original can't leave out the lines you haven't sung. */
export const outdated = (r: Report): string | null =>
  r.stale === true ? 'An older meek listened to this song, so the lines you haven’t sung still count. Add it once more to leave them out.' : null

const said = (when: boolean, text: string) => (when ? [text] : [])

/** What to know in your DAW beside a unit's settings, once they match. */
export function tips(r: Report): Record<Unit, string[]> {
  const { highpass } = r.voice
  const beat = (r.delay.status !== 'unknown' && r.delay.orig?.note) || 'free time'
  const wrong = (key: string) => (row(r, key)?.status === 'fix' ? gap(r, key) : 0)
  const [esses, buried] = [wrong('sib_peak'), wrong('presence_p10')]
  return {
    eq: said(highpass !== null, `Low cut: safe up to ${num(highpass, 0)} Hz for your lowest note.`),
    comp: [],
    room: [],
    delay: said(!beat.startsWith('free time'), `Synced to the song: ${beat}.`),
    level: [
      ...said(esses > 0, `De-ess: your esses are ${num(esses, 0)} dB hotter.`),
      ...said(buried < 0, `Duck the music's 1–5 kHz under the voice: it gets buried by ${num(-buried, 0)} dB.`),
    ],
  }
}
