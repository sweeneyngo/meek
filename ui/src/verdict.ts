import { cuts } from './desk'
import { num } from './format'
import { ALL, perKind } from './kinds/all'
import { EAR, MATCH, gap, inSong, near, off, row, said, voiceIn } from './kinds/judging'
import type { Verdict } from './kinds/kind'
import { CENTERS, response } from './pictures'
import type { Band, Fit, Odd, Report, Unit } from './types'

export { FLOOR, inSong } from './kinds/judging'
export type { Verdict } from './kinds/kind'

const REGIONS: { from: number; words: [string, string] }[] = [
  { from: 4000, words: ['Dull', 'Harsh'] },
  { from: 900, words: ['Hollow', 'Honky'] },
  { from: 0, words: ['Thin', 'Muddy'] },
]

/** The part of the spectrum that is furthest off, and which way. A gap is a frequency, and how far yours is over there. */
function furthest(gaps: readonly (readonly [number, number])[]): string {
  const parts = REGIONS.map(({ from, words }, i) => {
    const to = REGIONS[i - 1]?.from ?? Infinity
    const here = gaps.filter(([f]) => f >= from && f < to).map(([, db]) => db)
    const mean = here.length > 0 ? here.reduce((a, b) => a + b, 0) / here.length : 0
    return { mean, word: mean < 0 ? words[0] : words[1] }
  })
  return parts.reduce((a, b) => (Math.abs(b.mean) > Math.abs(a.mean) ? b : a)).word
}

/** What a high cut takes away may have no number. */
const region = (fit: Fit) => (fit.bands.some(({ kind }) => kind === 'high cut') ? 'Harsh' : furthest(fit.by_band))

function eq(r: Report): Verdict {
  const fit = r.tone.fit
  if (fit === null) return EAR
  if (fit.bands.length === 0) return MATCH
  return { status: 'fix', word: region(fit), near: fit.bands.every((b) => !cuts(b.kind) && Math.abs(b.gain) < 3) }
}

function level(r: Report): Verdict {
  const jumps = [...r.rides.map((x) => x.db), ...r.sections.filter((s) => s.status === 'fix').map((s) => s.diff ?? 0)]
  const word = off(r, 'level', ['Too quiet', 'Too loud']) ?? (jumps.length > 0 ? 'Jumps around' : null)
  if (word === null) return MATCH
  return { status: 'fix', word, near: r.dynamics.filter((x) => x.key === 'level').every(near) && jumps.every((db) => Math.abs(db) < 3) }
}

const JUDGES: Record<Unit, (r: Report) => Verdict> = { ...perKind((unit) => ALL[unit].judge), eq, level }

const HEARS: Record<Unit, readonly string[]> = { ...perKind((unit) => ALL[unit].hears), eq: ['tone'], level: [] }

/** A part as you named it. Only plain words take a `the`: not `Verse 1`, `A` or `サビ`, nor what has one, as `The Drop`. */
const called = (part: string) => (/^(?!the\b)(?:[a-z]{2,}(?:[ '-]|$))+$/i.test(part) ? `the ${part}` : part)

/** A block's word, as a difference between two voices: a singer may be brighter in one part on purpose. */
const THAN: Record<string, string> = {
  Dull: 'duller',
  Harsh: 'harsher',
  Hollow: 'more hollow',
  Honky: 'more honky',
  Thin: 'thinner',
  Muddy: 'muddier',
}

/** How one part differs, and what would change that. */
function differs(unit: Unit, odd: Odd): [string, string] {
  const part = called(odd.part)
  if (unit !== 'eq' && unit !== 'level') return ALL[unit].differs?.(part, odd) ?? ['', '']
  return voiceIn(part, (odd.fit && THAN[region(odd.fit)]) ?? 'different', 'EQ')
}

/** What to do about one part in the project: a unit here is set once for the whole song. */
function askPart(unit: Unit, odd: Odd): string {
  const [how, change] = differs(unit, odd)
  return `${how}. If that isn't on purpose, ${change} in your project`
}

/** What a unit says. If only one part is off, it names that part. */
export function judge(r: Report, unit: Unit): Verdict {
  const song = JUDGES[unit](r)
  const odd = (r.odd ?? []).filter(({ key }) => HEARS[unit].includes(key))
  const [worst] = odd
  if (!worst || (unit === 'room' && ALL.room.besides?.(r, odd) === true)) return song
  // In that part, the first reading from the top counts, as it does for a song.
  const first = HEARS[unit].flatMap((key) => odd.filter((one) => one.key === key && one.part === worst.part))[0] ?? worst
  return { status: 'fix', word: `Not in ${called(worst.part)}`, ask: askPart(unit, first), song }
}

/** Whether your low cuts and low shelves take less than half of what meek's low cut takes an octave under it. A bell only digs a hole there. */
function lacksLowCut(bands: Band[], asked: Band[]): boolean {
  const cut = asked.find(({ kind }) => kind === 'low cut')
  const low = bands.filter(({ kind }) => kind === 'low cut' || kind === 'low shelf')
  return cut !== undefined && response(low, cut.freq / 2) > response([cut], cut.freq / 2) / 2
}

/** Where your EQ differs most from meek's, in a word. Where they are the same, core's `word` stands. */
function fromMeeks(bands: Band[], asked: Band[], word: string): string {
  const gaps = CENTERS.map((f) => [f, response(bands, f) - response(asked, f)] as const)
  return gaps.some(([, db]) => Math.abs(db) >= 0.05) ? furthest(gaps) : word
}

/**
 * What core can't say of an EQ that needs a cut. It has no number where a cut took everything away, so the word goes by how
 * your bands differ from meek's, which is what their cards show. And it only finds a low cut beside a missing high one, so
 * with that one set it would call the EQ a match whatever the lows do.
 */
export function withCuts(v: Verdict, bands: Band[], asked: Band[]): Verdict {
  if (!asked.some(({ kind }) => cuts(kind))) return v
  const song = inSong(v)
  const lacks = lacksLowCut(bands, asked)
  if (song.status === 'unknown' || (song.status === 'ok' && !lacks)) return v
  const word = song.status === 'ok' ? 'Muddy' : fromMeeks(bands, asked, song.word)
  const now: Verdict = { ...song, status: 'fix', word, near: song.near === true && !lacks }
  return v.song ? { ...v, song: now } : now
}

/** What stands on the block. A part has to wait while the unit still `helps` the whole song. */
export const shown = (v: Verdict, helps: boolean): Verdict => (helps ? inSong(v) : v)

/** What a unit is there to add. Anything else a unit can be is too much, or the wrong kind. */
const LACKS = new Set(['Uneven', 'Dry', 'Missing'])
const over = (v: Verdict) => v.status === 'fix' && !LACKS.has(v.word)

/** Whether what is wrong `now` came with the render, which says `own` by itself. */
export const inRender = (own: Verdict, now: Verdict) => over(own) && over(now)

/** What to do about a unit that already has too much, which nothing added here can take away. */
export function redo(unit: Unit, v: Verdict, drop: boolean): string {
  const what: Record<Unit, string> = {
    eq: 'Ease the EQ in your project',
    ...perKind((one) => ALL[one].redo),
    level: 'Even out the volume in your project',
  }
  return `${v.ask ?? what[unit]}${drop ? ', then drop a new render' : ''}.`
}

/** What to know about a song whose original can't leave out the lines you haven't sung. */
export const outdated = (r: Report): string | null =>
  r.stale === true ? 'An older meek listened to this song, so the lines you haven’t sung still count. Add it once more to leave them out.' : null

/** What to know in your DAW beside a unit's settings, once they match. `asked` is the EQ meek asks for: how far a low cut is safe would contradict one. */
export function tips(r: Report, asked: Band[] = []): Record<Unit, string[]> {
  const { highpass } = r.voice
  const wrong = (key: string) => (row(r, key)?.status === 'fix' ? gap(r, key) : 0)
  const [esses, buried] = [wrong('sib_peak'), wrong('presence_p10')]
  return {
    eq: said(highpass !== null && !asked.some(({ kind }) => kind === 'low cut'), `Low cut: safe up to ${num(highpass, 0)} Hz for your lowest note.`),
    ...perKind((unit) => ALL[unit].tips?.(r, asked) ?? []),
    level: [
      ...said(esses > 0, `De-ess: your esses are ${num(esses, 0)} dB hotter.`),
      ...said(buried < 0, `Duck the music's 1–5 kHz under the voice: it gets buried by ${num(-buried, 0)} dB.`),
    ],
  }
}
