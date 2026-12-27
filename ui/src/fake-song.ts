/** For tests: a song that nobody ever sang, as the file that `meek check` writes for the page. */
import type { Played } from './brain'
import type { Report, Row, Settings } from './types'

const FPS = 100
const BANDS = 24
/** Six lines of 1.8 s with 1.2 s of rest after each, so that a reverb and an echo can be heard. */
const [LINES, LINE, SUNG, FIRST] = [6, 3, 1.8, 0.5]
const FRAMES = FPS * (FIRST + LINES * LINE)
const PITCH = 220
const starts = Array.from({ length: LINES }, (_, i) => FIRST + i * LINE)
/** The first lines are the Verse, and the others are the Chorus. */
const VERSE = 2

/** What the original's mix has on it. The same voice without it is what you sing. */
const SOUND: Settings = {
  eq: [{ kind: 'high shelf', freq: 4000, gain: 6, bw: 1 }],
  comp: { threshold: -24, ratio: 4 },
  room: { decay: 1.2, send: -12, high_cut: 6000, low_cut: 200, width: 1 },
  delay: { ms: 310, level: -10, feedback: -8 },
  level: 5,
  moves: [],
}

/** How long each syllable is in ms, and how loud in dB. Uneven, so that an echo fits at one time only. */
const SYLLABLES = [180, 260, 140, 320, 220, 160, 280, 240]
const LOUD = [0, -9, -3, -12, -1, -7, -14, -4]

const power = (db: number) => 10 ** (db / 10)
const sum = (x: readonly number[]) => x.reduce((a, b) => a + b, 0)
/** The same thing `n` times over, in one row. */
const times = (n: number, x: readonly number[]) => Array.from({ length: n }, () => x).flat()

/** A voice by the millisecond, as power. `gain` is in dB, for each line. */
function sing(gain: (line: number) => number): number[] {
  const out = times(FRAMES * 10, [0])
  starts.forEach((start, line) => {
    let at = Math.round(1000 * start)
    SYLLABLES.forEach((_, i) => {
      const [length, loud] = [SYLLABLES[(i + 3 * line) % 8] ?? 0, LOUD[(i + 5 * line) % 8] ?? 0]
      out.fill(power(loud + gain(line) - 14), at, at + length - 30)
      at += length
    })
  })
  return out
}

/** Loudest around 500 Hz. `bright` is for what is from 5 kHz up, in dB. */
function colour(bright: number): number[] {
  const bands = Array.from({ length: BANDS }, (_, b) => power(-1.5 * Math.abs(b - 8) + (b > 17 ? bright : 0)))
  return bands.map((x) => x / sum(bands))
}

/** What meek measured in a voice, but for the lines. */
type Read = { report?: Report; tone: number[] }

const packed = (numbers: number[]) => numbers.map((x) => ((new Uint32Array(new Float32Array([x]).buffer)[0] ?? 0) >>> 12).toString(16).padStart(5, '0')).join('')

/** The original as meek keeps it, a `Profile` in core. */
function reference({ report, tone }: Read) {
  const of = (key: string) => [...(report?.dynamics ?? []), ...(report?.space ?? [])].find((row: Row) => row.key === key)?.yours ?? null
  const echo = report?.delay.yours
  const spans = starts.map((s) => [s, s + SUNG, s + SUNG].map((x) => Math.round(x * FPS)))
  const width = power(of('width') ?? -60)
  /** The voice and the music in each band, both as a whole, what is left of the music, and the voice's middle and sides. */
  const sums = [...tone.map(power), ...times(BANDS, [1]), 1, 1, 0, 1, width]
  const line = { frames: packed(times(SUNG * FPS, [0, 0, 0, PITCH])), sums: packed(times(6, sums)), swing: of('micro'), rest: '' }
  return {
    spans,
    phrases: starts.map((s, i) => [s, s + SUNG, (report?.phrases[i]?.yours ?? 0) + (report?.level ?? 0)]),
    sung: starts.map(() => true),
    level: null, spread: null, micro: of('micro'), presence_p10: of('presence_p10'), sib_peak: of('sib_peak'), width: of('width'),
    tone, band_snr: tone.map(() => 60), band_power: tone,
    f0: [PITCH, PITCH, PITCH], sub_bass: -60, bleed: -120, bleed_bands: tone.map(() => -120), rests: LINES, tempo: 120,
    sections: [[0, starts[VERSE], 'Verse', 0], [starts[VERSE], FRAMES / FPS, 'Chorus', 0]],
    tail_early: of('tail_early'), tail_floor: -120, tail_rt60: of('tail_rt60'), tail_highs: of('tail_highs'), tail_lows: of('tail_lows'), tail_width: of('tail_width'),
    delay: echo ? echo.ms / 1000 : null, delay_level: echo?.level ?? null, delay_feedback: echo?.feedback ?? null,
    lines: starts.map(() => line), cut: -20,
  }
}

const size = (n: number) => new Uint32Array([n])

/** The file, as `Rig::to_bytes` in core lays it out. */
function rigOf(voice: number[], bright: (line: number) => number, original: Read): ArrayBuffer {
  const music = times(FRAMES, [0.01])
  const loud = music.map((_, t) => sum(voice.slice(Math.max(0, 10 * t - 10), 10 * t + 10)) / 20)
  const colours = starts.map((_, line) => colour(bright(line)))
  const bands = loud.flatMap((x, t) => (colours[Math.max(0, Math.floor((t / FPS - FIRST) / LINE))] ?? []).map((share) => x * share))
  const checked = { bleed: -120, bleed_bands: times(BANDS, [-120]), lag_ms: 0, corr: 1 }
  const about = new TextEncoder().encode(JSON.stringify([reference(original), checked]))
  const silence = loud.map(() => 0)
  const curves = [loud, bands, loud, silence, loud.map((x) => (x > 0 ? PITCH : NaN)), voice, music, times(FRAMES, times(BANDS, [0.01 / BANDS])), loud, silence, silence]
  const parts = [new TextEncoder().encode('MEEKRIG2'), size(about.length), about, ...curves.flatMap((x) => [size(x.length), new Float32Array(x)])]
  const out = new Uint8Array(sum(parts.map((x) => x.byteLength)))
  let at = 0
  for (const part of parts) {
    out.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), at)
    at += part.byteLength
  }
  return out.buffer
}

/** All it needs of core. It speaks in `Settings`, whatever the page asks with. */
type Asks = { open: (rig: ArrayBuffer) => Promise<unknown>; play: (settings: Settings) => Promise<Pick<Played, 'report' | 'tone'>> }

/**
 * Your voice, and the original it is held against: the same one through `SOUND`, as core hears it. So every block has something
 * to do. One line is too quiet, which takes a volume move, and the Verse is dull, which nothing that is set for the whole song
 * can put right.
 */
export async function fakeSong({ open, play }: Asks): Promise<ArrayBuffer> {
  await open(rigOf(sing(() => 0), () => 0, { tone: colour(0).map(() => 0) }))
  const { report, tone } = await play(SOUND)
  return rigOf(sing((line) => (line === 4 ? -8 : 0)), (line) => (line < VERSE ? -14 : 0), { report, tone: tone.yours })
}
