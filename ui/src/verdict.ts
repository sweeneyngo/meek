import { num } from './format'
import type { Report, Row, Status, Unit } from './types'

/** How one unit compares with the original: a word for its lamp, and which way it is off. */
export type Verdict = { status: Status; word: string; more?: string }

const MATCH: Verdict = { status: 'ok', word: 'Match' }
const EAR: Verdict = { status: 'unknown', word: 'By ear' }
const FLOOR = -59.5

const row = (r: Report, key: string): Row | undefined => [...r.dynamics, ...r.space].find((x) => x.key === key)

const yours = (r: Report, key: string) => row(r, key)?.yours ?? 0
const gap = (r: Report, key: string) => row(r, key)?.diff ?? 0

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
  return { status: 'fix', word: worst.word }
}

function comp(r: Report): Verdict {
  const word = off(r, 'micro', ['Squashed', 'Uneven'])
  return word === null ? MATCH : { status: 'fix', word }
}

const TAILS: [string, [string, string]][] = [
  ['tail_early', ['Too dry', 'Too wet']],
  ['tail_rt60', ['Too short', 'Too long']],
  ['tail_highs', ['Too dark', 'Too bright']],
  ['tail_lows', ['Too thin', 'Too muddy']],
  ['tail_width', ['Too narrow', 'Too wide']],
  ['width', ['Too narrow', 'Too wide']],
]

function room(r: Report): Verdict {
  const wrong = TAILS.map(([key, words]) => ({ key, word: off(r, key, words) })).find((x) => x.word !== null)
  if (!wrong?.word) return row(r, 'tail_early')?.status === 'unknown' ? EAR : MATCH
  if (yours(r, 'tail_early') < FLOOR || yours(r, 'width') < FLOOR) return { status: 'fix', word: 'Dry' }
  const more = wrong.key === 'tail_early' ? { more: `about ${num(Math.abs(gap(r, wrong.key)), 0)} dB` } : {}
  return { status: 'fix', word: wrong.word, ...more }
}

function delay(r: Report): Verdict {
  const { status, orig } = r.delay
  if (status === 'ok') return MATCH
  if (status === 'unknown') return EAR
  if (orig === null) return { status, word: 'Not in the original' }
  return { status, word: r.delay.yours === null ? 'Missing' : 'Different' }
}

function level(r: Report): Verdict {
  const word = off(r, 'level', ['Too quiet', 'Too loud'])
  if (word !== null) return { status: 'fix', word }
  const jumps = r.rides.length > 0 || r.sections.some((s) => s.status === 'fix')
  return jumps ? { status: 'fix', word: 'Jumps around' } : MATCH
}

const JUDGES: Record<Unit, (r: Report) => Verdict> = { eq, comp, room, delay, level }

export const judge = (r: Report, unit: Unit): Verdict => JUDGES[unit](r)

/** What to do about a unit that already has too much, which nothing added here can take away. */
export function redo(unit: Unit, v: Verdict): string {
  const what: Record<Unit, string> = {
    eq: 'Ease the EQ in your project',
    comp: 'Ease the compressor in your project',
    room: v.word === 'Too wet' && v.more !== undefined ? `Turn the reverb in your project down ${v.more}` : `Your reverb is ${v.word.toLowerCase()}. Change it in your project`,
    delay: 'Turn the delay in your project off',
    level: 'Even out the volume in your project',
  }
  return `${what[unit]}, then drop a new render.`
}

const said = (when: boolean, text: string) => (when ? [text] : [])

/** What to know in your DAW beside a unit's settings, once they match. */
export function tips(r: Report): Record<Unit, string[]> {
  const { highpass } = r.voice
  const beat = r.delay.orig?.note ?? 'free time'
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
