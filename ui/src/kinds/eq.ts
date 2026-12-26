import { hz, num } from '../format'
import { freqAt, response } from '../pictures'
import type { Band, Fit, Report } from '../types'
import { BANDS, BAND_RANGE, FLAT, FREQ, GAIN, cuts, flat, isDoing, q, readBand, shownBand } from './bands'
import { EAR, MATCH, SET, said, voiceIn } from './judging'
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

/** This far apart over one of these, in dB, is a lot for two voices: `VOICES` in core. Up to here no word says that your tone is off. */
const VOICES = 6

type Region = { mean: number; bands: number; word: string }
/** How much of the whole difference a region makes up. Two bands that stand out are less than seven that are missing. */
const most = ({ mean, bands }: Region) => mean * mean * bands

/** `by_band` says how far yours is over the original at a frequency. */
function regions({ by_band }: Fit): Region[] {
  return REGIONS.map(({ from, words }, i) => {
    const to = REGIONS[i - 1]?.from ?? Infinity
    const here = by_band.filter(([f]) => f >= from && f < to).map(([, by]) => by)
    const mean = here.length > 0 ? here.reduce((a, b) => a + b, 0) / here.length : 0
    return { mean, bands: here.length, word: mean < 0 ? words[0] : words[1] }
  })
}
/** The region to name, as `to_name` in core picks it: the one with most of the difference. */
const toName = (fit: Fit): Region => regions(fit).reduce((a, b) => (most(b) > most(a) ? b : a))

/** What a cut takes away may have no number, so one that is missing has the word. */
function lacking({ bands }: Fit): string | undefined {
  if (bands.some(({ kind }) => kind === 'high cut')) return 'Harsh'
  return bands.some(({ kind }) => kind === 'low cut') ? 'Muddy' : undefined
}
const region = (fit: Fit) => lacking(fit) ?? toName(fit).word
const isFar = (fit: Fit) => lacking(fit) !== undefined || Boolean(fit.off) || regions(fit).some(({ mean }) => Math.abs(mean) >= VOICES)

/** With nothing missing, what still differs is left on purpose. Where nothing does, by hand or with a cut, it is a match, however far off the take was. */
function judge(r: Report): Verdict {
  const { fit } = r.tone
  if (fit === null) return EAR
  const about = fit.says ? { says: fit.says } : {}
  if (fit.bands.length === 0) return { ...(fit.left ? SET : MATCH), ...about }
  return { status: 'fix', word: isFar(fit) ? region(fit) : 'Close', near: !isFar(fit), ...about }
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
