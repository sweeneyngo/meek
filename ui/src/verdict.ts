import { cuts } from './desk'
import { num } from './format'
import { CENTERS, response } from './pictures'
import type { Band, Delay, Echo, Fit, Odd, Report, Row, Status, Unit } from './types'

/**
 * How one unit compares with the original: one word for it. `near` is off by little. `ask` is what to do in the
 * project when nothing here can help. `song` is there when only one part is off, and says how the whole song compares.
 */
export type Verdict = { status: Status; word: string; near?: boolean; ask?: string; song?: Verdict }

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

/** The part of the spectrum that is furthest off, and which way. A gap is a frequency, and how far yours is over there. */
function furthest(gaps: readonly (readonly [number, number])[]): string {
  const parts = REGIONS.map(({ from, words }, i) => {
    const to = REGIONS[i - 1]?.from ?? Infinity
    const here = gaps.filter(([f]) => f >= from && f < to).map(([, db]) => db)
    const mean = here.length > 0 ? here.reduce((x, y) => x + y, 0) / here.length : 0
    return { mean, word: mean < 0 ? words[0] : words[1] }
  })
  return parts.reduce((x, y) => (Math.abs(y.mean) > Math.abs(x.mean) ? y : x)).word
}

/** What a high cut takes away may have no number. */
const region = (fit: Fit) => (fit.bands.some(({ kind }) => kind === 'high cut') ? 'Harsh' : furthest(fit.by_band))

function eq(r: Report): Verdict {
  const fit = r.tone.fit
  if (fit === null) return EAR
  if (fit.bands.length === 0) return MATCH
  return { status: 'fix', word: region(fit), near: fit.bands.every((b) => !cuts(b.kind) && Math.abs(b.gain) < 3) }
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

/** Every reading of the reverb that is off, the one that counts first. */
const wrongTails = (r: Report) =>
  TAILS.flatMap(([key, words]) => {
    const word = off(r, key, words)
    return word === null ? [] : [{ word, by: gap(r, key), key }]
  })

function room(r: Report): Verdict {
  const [wrong] = wrongTails(r)
  if (!wrong) return row(r, 'tail_early')?.status === 'unknown' ? EAR : MATCH
  if (dry(r) && wrong.by < 0) return { status: 'fix', word: 'Dry' }
  return { status: 'fix', word: wrong.word, near: r.space.every(near), ask: less(wrong.key, wrong.word, wrong.by) }
}

const apart = (a: number | null, b: number | null) => Math.abs((a ?? 0) - (b ?? 0))

/** Whether two echoes would pass for each other: the same time, and about as loud and as many. */
const alike = (a: Echo, b: Echo) => Math.abs(a.ms / b.ms - 1) <= 0.05 && apart(a.level, b.level) < 8 && apart(a.feedback, b.feedback) < 6

function delay({ delay: { status, orig, yours: mine } }: { delay: Delay }): Verdict {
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

const HEARS: Record<Unit, string[]> = { eq: ['tone'], comp: ['micro'], room: TAILS.map(([key]) => key), delay: ['delay'], level: [] }
const OWN: Record<Unit, string> = { eq: 'EQ', comp: 'compressor', room: 'reverb', delay: 'delay', level: 'level' }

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
  Squashed: 'more squashed',
  Uneven: 'less even',
  'Too short': 'shorter',
  'Too long': 'longer',
  'Too dark': 'darker',
  'Too bright': 'brighter',
  'Too thin': 'thinner',
  'Too muddy': 'muddier',
  'Too narrow': 'narrower',
  'Too wide': 'wider',
}

/** What is off in a part, in the word its block would have if the whole song was. */
function wordOf({ key, diff, fit }: Odd): string {
  if (fit) return region(fit)
  const [under, over] = TAILS.find(([tail]) => tail === key)?.[1] ?? ['Squashed', 'Uneven']
  return (diff ?? 0) < 0 ? under : over
}

/** How a delay differs in a part, and what would change that. Either may be the only one that has one. */
function delayIn(part: string, { orig, yours: mine }: Delay): [string, string] {
  if (orig === null) return [`In ${part} the original has no delay, and yours has`, 'switch yours off there']
  if (mine === null) return [`In ${part} the original has a delay, and yours has none`, 'add one there']
  return [`In ${part} your delay is not the original's`, 'give that part its own delay']
}

/** How a part's reverb or voice differs, and what would change that. */
function roomIn(part: string, key: string, by: number, than: string): [string, string] {
  if (key === 'tail_early') return [`In ${part} your reverb is about ${num(Math.abs(by), 0)} dB ${by < 0 ? 'quieter' : 'louder'} than the original's`, `turn it ${by < 0 ? 'up' : 'down'} there`]
  if (key === 'width') return [`In ${part} your voice is ${than} than the original's`, by < 0 ? 'add doubles or a wider reverb there' : 'use fewer doubles or less reverb there']
  return [`In ${part} your reverb is ${than} than the original's`, 'give that part its own reverb']
}

/** How one part differs, and what would change that. */
function differs(unit: Unit, odd: Odd): [string, string] {
  const part = called(odd.part)
  if (odd.delay) return delayIn(part, odd.delay)
  const than = THAN[wordOf(odd)] ?? 'different'
  if (unit === 'room') return roomIn(part, odd.key, odd.diff ?? 0, than)
  return [`In ${part} your voice is ${than} than the original's`, `give that part its own ${OWN[unit]}`]
}

/** What to do about one part in the project: a unit here is set once for the whole song. */
function askPart(unit: Unit, odd: Odd): string {
  const [how, change] = differs(unit, odd)
  return `${how}. If that isn't on purpose, ${change} in your project`
}

/** Whether the whole song's reverb is clearly off in something else than these parts. */
function besides(r: Report, odd: Odd[]): boolean {
  const [wrong] = wrongTails(r)
  return wrong !== undefined && room(r).near !== true && !odd.some(({ key }) => key === wrong.key)
}

/** What a unit says. If only one part is off, it names that part. */
export function judge(r: Report, unit: Unit): Verdict {
  const song = JUDGES[unit](r)
  const odd = (r.odd ?? []).filter(({ key }) => HEARS[unit].includes(key))
  const [worst] = odd
  if (!worst || (unit === 'room' && besides(r, odd))) return song
  // In that part, the first reading from the top counts, as it does for a song.
  const first = HEARS[unit].flatMap((key) => odd.filter((one) => one.key === key && one.part === worst.part))[0] ?? worst
  return { status: 'fix', word: `Not in ${called(worst.part)}`, ask: askPart(unit, first), song }
}

/** What a unit says about the song as a whole, which is all that its knobs can change. */
export const inSong = (v: Verdict): Verdict => v.song ?? v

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

/** What to know in your DAW beside a unit's settings, once they match. `asked` is the EQ meek asks for: how far a low cut is safe would contradict one. */
export function tips(r: Report, asked: Band[] = []): Record<Unit, string[]> {
  const { highpass } = r.voice
  const beat = (r.delay.status !== 'unknown' && r.delay.orig?.note) || 'free time'
  const wrong = (key: string) => (row(r, key)?.status === 'fix' ? gap(r, key) : 0)
  const [esses, buried] = [wrong('sib_peak'), wrong('presence_p10')]
  return {
    eq: said(highpass !== null && !asked.some(({ kind }) => kind === 'low cut'), `Low cut: safe up to ${num(highpass, 0)} Hz for your lowest note.`),
    comp: [],
    room: [],
    delay: said(!beat.startsWith('free time'), `Synced to the song: ${beat}.`),
    level: [
      ...said(esses > 0, `De-ess: your esses are ${num(esses, 0)} dB hotter.`),
      ...said(buried < 0, `Duck the music's 1–5 kHz under the voice: it gets buried by ${num(-buried, 0)} dB.`),
    ],
  }
}
