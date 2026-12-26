import { hz, num } from '../format'
import { CENTERS, freqAt, response } from '../pictures'
import type { Band, Fit, Report } from '../types'
import { BANDS, BAND_RANGE, FLAT, FREQ, GAIN, cuts, flat, isDoing, q, readBand, shownBand } from './bands'
import { EAR, MATCH, inSong, said, voiceIn } from './judging'
import type { Daw, Kind, Panel, Setting, Verdict } from './kind'
import { full, like, only, set } from './panel'
import { clamp, db } from './scale'

const change = (eq: Band[], i: number, to: { freq?: number; gain?: number }): Band[] => eq.map((b, j) => (i === j ? { ...b, ...to } : b))

const knobs: Kind<Band[], 'freq' | 'gain'>['knobs'] = {
  freq: {
    name: 'Frequency',
    scale: FREQ,
    show: hz,
    get: (eq, i) => eq[i]?.freq ?? 1000,
    set: (eq, freq, i) => change(eq, i, { freq }),
  },
  gain: {
    name: 'Gain',
    scale: GAIN,
    show: db,
    get: (eq, i) => eq[i]?.gain ?? 0,
    set: (eq, gain, i) => change(eq, i, { gain }),
  },
}

/** `3.2k +2 q1.1` moves a band there. Any of the three, or a kind, only does that one. */
const band = (i: number): Setting<Band[]> => ({
  name: String(i + 1),
  takes: '<Hz> <dB>',
  range: `such as 3.2k +2 q1.1 or low cut 80, ${BAND_RANGE}. Only a bell has a q, and a cut has no gain`,
  show: (eq) => (eq[i] ? shownBand(eq[i]) : ''),
  read(text, eq) {
    const was = eq[i]
    const next = was ? readBand(text, was) : null
    return next && eq.map((one, j) => (i === j ? next : one))
  },
})

/** One band more, at the end: `eq + bell 3.2k +2 q1.1`. */
const ADD: Setting<Band[]> = {
  name: '+',
  takes: '<band>',
  range: `such as + bell 3.2k +2 q1.1 or + low cut 80, up to ${BANDS} bands`,
  show: () => '',
  read(text, eq) {
    const next = eq.length < BANDS ? readBand(text, { kind: 'bell', freq: Number.NaN, gain: 0, bw: 1 }) : null
    return next && Number.isFinite(next.freq) ? [...eq, next] : null
  },
  said: (eq) => eq.slice(-1).map(shownBand).join(''),
}

/** One band less: `eq - 2`. There is always one left. */
const drop = (bands: number): Setting<Band[]> => ({
  name: '-',
  takes: '<band>',
  range: `takes out a band from 1 to ${bands}, as long as one is left`,
  show: () => '',
  read(text, eq) {
    const at = Number(text) - 1
    return eq.length > 1 && eq[at] ? eq.filter((_, j) => j !== at) : null
  },
  said: (_, text) => text,
})

export const counted = (bands: number) => (bands === 1 ? '1 band' : `${bands} bands`)

const REGIONS: { from: number; words: [string, string] }[] = [
  { from: 4000, words: ['Dull', 'Harsh'] },
  { from: 900, words: ['Hollow', 'Honky'] },
  { from: 0, words: ['Thin', 'Muddy'] },
]

/** The part of the spectrum that is furthest off, and which way. A gap is a frequency, and how far yours is over there. */
function furthest(gaps: readonly (readonly [number, number])[]): string {
  const parts = REGIONS.map(({ from, words }, i) => {
    const to = REGIONS[i - 1]?.from ?? Infinity
    const here = gaps.filter(([f]) => f >= from && f < to).map(([, by]) => by)
    const mean = here.length > 0 ? here.reduce((a, b) => a + b, 0) / here.length : 0
    return { mean, word: mean < 0 ? words[0] : words[1] }
  })
  return parts.reduce((a, b) => (Math.abs(b.mean) > Math.abs(a.mean) ? b : a)).word
}

/** What a high cut takes away may have no number. */
const region = (fit: Fit) => (fit.bands.some(({ kind }) => kind === 'high cut') ? 'Harsh' : furthest(fit.by_band))

function judge(r: Report): Verdict {
  const fit = r.tone.fit
  if (fit === null) return EAR
  if (fit.bands.length === 0) return MATCH
  return { status: 'fix', word: region(fit), near: fit.bands.every((b) => !cuts(b.kind) && Math.abs(b.gain) < 3) }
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
  return gaps.some(([, by]) => Math.abs(by) >= 0.05) ? furthest(gaps) : word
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

/** The same words as a difference between two voices: a singer may be brighter in one part on purpose. */
const THAN: Record<string, string> = {
  Dull: 'duller',
  Harsh: 'harsher',
  Hollow: 'more hollow',
  Honky: 'more honky',
  Thin: 'thinner',
  Muddy: 'muddier',
}

/** How wide REAPER would call a shelf as gentle as meek's, or a cut, by its own way of counting bells. */
const SHELF = 1.9

const SHAPE: Record<Daw, Record<Band['kind'], string>> = {
  reaper: { bell: 'Band', 'low shelf': 'Low shelf', 'high shelf': 'High shelf', 'low cut': 'High pass', 'high cut': 'Low pass' },
  plugins: { bell: 'Bell', 'low shelf': 'Low Shelf', 'high shelf': 'High Shelf', 'low cut': 'Low Cut', 'high cut': 'High Cut' },
  live: { bell: 'Bell', 'low shelf': 'Low Shelf', 'high shelf': 'High Shelf', 'low cut': '12 dB Low Cut', 'high cut': '12 dB High Cut' },
}

function eqPanel(daw: Daw, plugin: string, maker: string): (eq: Band[], band: number) => Panel {
  return (eq, at) => {
    const b = eq[at] ?? { kind: 'bell', freq: 1000, gain: 0, bw: 1 }
    const octaves = b.kind === 'bell' ? b.bw : SHELF
    const width = {
      reaper: { ...set('Bandwidth', `${num(octaves)} oct`, octaves / 4), rough: b.kind !== 'bell' && !cuts(b.kind) },
      plugins: { ...set('Q', num(q(b, Math.SQRT2)), 0.5), rough: b.kind === 'bell' },
      live: { ...set('Q', num(q(b, 1), 2), 0.5), rough: b.kind === 'bell' },
    }
    const names = { reaper: 'Type', plugins: 'Shape', live: 'Filter' }
    const freq = like(knobs.freq, eq, daw === 'live' ? 'Freq' : 'Frequency', { band: at, value: daw === 'reaper' ? full(b.freq) : hz(b.freq) })
    const gain = like(knobs.gain, eq, 'Gain', { band: at })
    // A cut has no gain. ReaEQ shows one on every band, FabFilter asks how steep a cut is, and Live says it with the kind.
    const amount = cuts(b.kind) ? { reaper: [gain], plugins: [only('Slope', '12 dB/oct')], live: [] }[daw] : [gain]
    return { plugin, maker, controls: [only(names[daw], SHAPE[daw][b.kind]), freq, ...amount, width[daw]] }
  }
}

export const eq: Kind<Band[], 'freq' | 'gain'> = {
  name: 'eq',
  jp: '音色',
  title: 'EQ',
  about: 'shapes the tone',
  such: 'eq 1 3.2k +2',
  isSend: false,
  rest: [FLAT],
  untouched: (bands) => bands.map(flat),
  // Each band has its own filter, by its place. So a flat one stays, or those after it would move while it is dragged.
  isDoing: (bands) => bands.some(isDoing),
  knobs,
  more: (bands) => [...bands.map((_, i) => band(i)), ADD, drop(bands.length)],
  main: (bands) => counted(bands.filter(isDoing).length),
  stamp(screen, { set: bands }, color) {
    const { w, h } = screen
    const middle = (h - 1) / 2
    const curve = Array.from({ length: w }, (_, x) => clamp(middle - (response(bands, freqAt(x + 0.5, w)) / 12) * middle, 0, h - 1))
    screen.row(middle, 'line', 2)
    curve.forEach((y, x) => screen.box({ x, y: Math.min(y, middle), w: 1, h: Math.abs(y - middle) }, color, 0.35))
    screen.line(curve, color)
  },
  judge,
  hears: ['tone'],
  differs: (part, { fit }) => voiceIn(part, (fit && THAN[region(fit)]) ?? 'different', 'EQ'),
  redo: 'Ease the EQ in your project',
  tips: ({ voice: { highpass } }, asked) =>
    said(highpass !== null && !asked.some(({ kind }) => kind === 'low cut'), `Low cut: safe up to ${num(highpass, 0)} Hz for your lowest note.`),
  panels: {
    reaper: eqPanel('reaper', 'ReaEQ', 'REAPER'),
    plugins: eqPanel('plugins', 'Pro-Q 4', 'FabFilter'),
    live: eqPanel('live', 'EQ Eight', 'Ableton Live'),
  },
}
