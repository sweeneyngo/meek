// Writes the hosted page's demo song from scratch: a tune, a backing and two singers, with no recordings.
//
//   node scripts/demo-song.mjs <folder>
//
// Gives three dry tracks of 32-bit floats at 48 kHz: music.f32 (stereo), and theirs.f32 and yours.f32 (mono),
// the same tune sung by the original singer and by you. The test `write_the_demo_song` mixes them.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RATE = 48000
const BEAT = 0.5
/** The tune is 32 beats and goes round without a seam. */
const ROUND = 16
const TAU = 2 * Math.PI

/** Where each part starts in the tune, and how loud it is. You sing every part alike, the original doesn't. */
const SONG = [
  { name: 'Intro', seconds: 8, from: 0, music: 0.5, theirs: 0, yours: 0 },
  { name: 'Verse', seconds: 16, from: 0, music: 0.7, theirs: 0.75, yours: 1 },
  { name: 'Chorus', seconds: 16, from: 0, music: 1, theirs: 1, yours: 1 },
  { name: 'Break', seconds: 8, from: 8, music: 0.6, theirs: 0, yours: 0 },
  { name: 'Chorus', seconds: 16, from: 0, music: 1, theirs: 1.05, yours: 1 },
  { name: 'Outro', seconds: 8, from: 8, music: 0.6, theirs: 0, yours: 0 },
]

/** Four lines in G major, as [beats, note, consonant, vowel], each starting on its own beat. */
const LINES = [
  { at: 0, notes: [[0.5, 64, 'k', 'i'], [0.5, 67, 'm', 'i'], [1, 69, 'n', 'o'], [0.5, 67, 'k', 'o'], [0.5, 64, '', 'e'], [1, 62, 'g', 'a'], [0.5, 66, 't', 'o'], [0.5, 64, 'd', 'o'], [1, 62, 'k', 'u']] },
  { at: 8, notes: [[0.5, 62, 'y', 'o'], [0.5, 66, 'r', 'u'], [1, 69, 'n', 'o'], [0.5, 66, 's', 'o'], [0.5, 62, 'r', 'a'], [1, 59, 'n', 'i'], [1.4, 64, 'n', 'e']] },
  { at: 16, notes: [[0.5, 64, 'h', 'a'], [0.5, 67, 'sh', 'i'], [1, 71, 'r', 'i'], [0.5, 69, 'd', 'a'], [0.5, 67, 'sh', 'i'], [1, 64, 't', 'a'], [0.5, 66, 'k', 'o'], [0.5, 69, 'k', 'o'], [1, 66, 'r', 'o']] },
  { at: 24, notes: [[0.5, 66, 'm', 'o'], [0.5, 62, '', 'u'], [1, 59, '', 'i'], [0.5, 62, 'ch', 'i'], [0.5, 64, 'd', 'o'], [1, 66, '', 'u'], [0.5, 67, 't', 'a'], [0.5, 66, '', 'u'], [0.4, 64, 'y', 'o']] },
]

/** The five resonances of the mouth for each vowel, in Hz, and how strong and how wide they are. */
const VOWELS = {
  a: [850, 1400, 2900, 4000, 5100],
  i: [330, 2650, 3350, 4300, 5300],
  u: [380, 1350, 2700, 3950, 5000],
  e: [520, 2200, 3000, 4100, 5200],
  o: [520, 950, 2800, 3900, 5000],
  nose: [270, 1500, 2500, 3600, 4800],
}
const STRENGTH = [1, 0.62, 0.4, 0.3, 0.17]
const WIDTH = [95, 120, 190, 270, 340]

/** How long a consonant is, how much voice and noise it has, where that noise sits, and the mouth's shape. */
const CONSONANTS = {
  '': { length: 0.03, voice: 0.85 },
  k: { length: 0.055, noise: 0.5, freq: 2100, q: 1.4, burst: true },
  t: { length: 0.045, noise: 0.55, freq: 5200, q: 1, burst: true },
  ch: { length: 0.08, noise: 0.75, freq: 4600, q: 1.2 },
  sh: { length: 0.1, noise: 0.7, freq: 4300, q: 1.1 },
  s: { length: 0.1, noise: 0.8, freq: 7600, q: 1 },
  h: { length: 0.07, voice: 0.05, noise: 0.22, freq: 1700, q: 0.7 },
  g: { length: 0.045, voice: 0.25, noise: 0.18, freq: 2000, q: 1.2, burst: true },
  d: { length: 0.04, voice: 0.25, noise: 0.22, freq: 4200, q: 1, burst: true },
  n: { length: 0.06, voice: 0.42, mouth: 'nose' },
  m: { length: 0.065, voice: 0.4, mouth: 'nose' },
  r: { length: 0.035, voice: 0.35, noise: 0.04, freq: 2500, q: 1 },
  y: { length: 0.06, voice: 0.7, mouth: 'i' },
}

const SAMPLES = ROUND * RATE
/** A singer is steered once per millisecond. */
const STEPS = ROUND * 1000
const PER_STEP = RATE / 1000
const HARMONICS = 48

const hz = (note) => 440 * 2 ** ((note - 69) / 12)
const around = (i, n) => ((i % n) + n) % n

/** The same numbers between 0 and 1 every time. */
function dice(seed) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Rounds off steps over a few milliseconds, forwards and backwards so that nothing comes late. */
function smooth(x, ms) {
  const keep = Math.exp(-1 / ms)
  const n = x.length
  let y = x[n - 1]
  for (const forwards of [true, true, false, false]) {
    for (let k = 0; k < n; k++) {
      const i = forwards ? k : n - 1 - k
      y = keep * y + (1 - keep) * x[i]
      x[i] = y
    }
  }
}

function bandpass(freq, q) {
  const w = (TAU * freq) / RATE
  const alpha = Math.sin(w) / (2 * q)
  const [b, a1, a2] = [alpha / (1 + alpha), (-2 * Math.cos(w)) / (1 + alpha), (1 - alpha) / (1 + alpha)]
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  return (x) => {
    const y = b * (x - x2) - a1 * y1 - a2 * y2
    ;[x2, x1, y2, y1] = [x1, x, y1, y]
    return y
  }
}

const NOTES = LINES.flatMap(({ at, notes }) => {
  let beat = at
  return notes.map(([beats, note, consonant, vowel], i) => {
    const start = beat
    beat += beats
    return { start, beats, note, sound: CONSONANTS[consonant], vowel, first: i === 0, last: i === notes.length - 1 }
  })
})

/**
 * What a singer does each millisecond: how loud, which pitch, which shape of the mouth, and the consonants'
 * noise. `uneven` is how far words jump in dB, `mouth` its size, `vibrato` in semitones, `loose` the timing in s.
 */
function score({ seed, uneven, mouth, vibrato, loose }) {
  const roll = dice(seed)
  const hiss = dice(seed + 99)
  const loud = new Float32Array(STEPS)
  const pitch = new Float32Array(STEPS)
  const shape = VOWELS.a.map(() => new Float32Array(STEPS))
  const noise = new Float32Array(SAMPLES)

  for (const { start, beats, note, sound, vowel, first, last } of NOTES) {
    const gain = 10 ** ((uneven * (2 * roll() - 1)) / 20)
    const on = Math.round((start * BEAT + loose * (2 * roll() - 1)) * 1000)
    const off = Math.round((start + beats) * BEAT * 1000) - (last ? 60 : 0)
    const lead = Math.round(sound.length * 1000)
    const form = (step, vowelNow) => VOWELS[vowelNow].forEach((f, q) => (shape[q][step] = f * mouth))

    for (let k = on - lead; k < off; k++) {
      const step = around(k, STEPS)
      const t = (k - on) / 1000
      const sung = k < on ? (sound.voice ?? 0) : 1 - 0.12 * Math.min(1, t)
      loud[step] = gain * sung * (last ? Math.min(1, (off - k) / 110) : 1)
      const scoop = first ? -1.2 * Math.exp(-(k - on + lead) / 45) : 0
      const swing = beats >= 1 ? vibrato * Math.min(1, Math.max(0, (t - 0.16) / 0.25)) * Math.sin(TAU * 5.6 * t) : 0
      pitch[step] = note + scoop + swing
      form(step, k < on ? (sound.mouth ?? vowel) : vowel)
    }
    for (let k = off; last && k < off + 1400; k++) {
      pitch[around(k, STEPS)] = note
      form(around(k, STEPS), vowel)
    }
    if (sound.noise === undefined) continue
    const filter = bandpass(sound.freq, sound.q)
    const n = Math.round((sound.length + 0.02) * RATE)
    for (let k = 0; k < n; k++) {
      const at = k / n
      const burst = at < 0.45 ? 0 : Math.exp(-7 * (at - 0.45))
      const envelope = sound.burst ? burst : Math.sin(Math.PI * at) ** 0.7
      noise[around((on - lead) * PER_STEP + k, SAMPLES)] += 0.42 * gain * sound.noise * envelope * filter(2 * hiss() - 1)
    }
  }
  smooth(loud, 5)
  smooth(pitch, 11)
  shape.forEach((x) => smooth(x, 12))
  return { loud, pitch, shape, noise, hiss }
}

/** Sings the tune: a sum of harmonics, each as loud as the mouth lets it be, with some breath. */
function sing(singer) {
  const { loud, pitch, shape, noise, hiss } = score(singer)
  const wander = dice(singer.seed + 7)
  const out = new Float32Array(SAMPLES)
  const phase = Float64Array.from({ length: HARMONICS }, wander)
  let before = new Float32Array(HARMONICS)
  let [drift, low, lower] = [0, 0, 0]

  for (let step = 0; step < STEPS; step++) {
    drift = 0.985 * drift + 0.0165 * (2 * wander() - 1)
    const f = hz(pitch[step] + 0.5 * drift)
    const now = new Float32Array(HARMONICS)
    for (let h = 0; h < HARMONICS && f * (h + 1) <= 15500; h++) {
      const through = STRENGTH.reduce((sum, g, q) => sum + g / Math.hypot(1, (f * (h + 1) - shape[q][step]) / WIDTH[q]), 0.02)
      now[h] = loud[step] * through * (h + 1) ** -0.78
    }
    for (let k = 0; k < PER_STEP; k++) {
      let voice = 0
      for (let h = 0; h < HARMONICS; h++) {
        phase[h] = (phase[h] + (f * (h + 1)) / RATE) % 1
        const a = before[h] + ((now[h] - before[h]) * k) / PER_STEP
        if (a > 1e-6) voice += a * Math.sin(TAU * phase[h])
      }
      const x = 2 * hiss() - 1
      low += 0.35 * (x - low)
      lower += 0.12 * (low - lower)
      const breath = 0.022 * loud[step] * (x - lower)
      const i = step * PER_STEP + k
      out[i] = 0.2 * voice + 0.5 * noise[i] + breath
    }
    before = now
  }
  return out
}

/** Chords, bass, bells and drums, as [left, right]. */
function backing() {
  const roll = dice(5)
  const sides = [new Float32Array(SAMPLES), new Float32Array(SAMPLES)]
  /** Adds `seconds` of `sound(t, how far along)` at `start`, from left (-1) to right (1). */
  const play = (start, seconds, sound, pan = 0) => {
    const angle = ((pan + 1) * Math.PI) / 4
    const [left, right] = [Math.SQRT2 * Math.cos(angle), Math.SQRT2 * Math.sin(angle)]
    const n = Math.round(seconds * RATE)
    for (let k = 0; k < n; k++) {
      const v = sound(k / RATE, k / n)
      const i = around(Math.round(start * RATE) + k, SAMPLES)
      sides[0][i] += v * left
      sides[1][i] += v * right
    }
  }
  /** A tone with harmonics that fall off by `slope`. */
  const tone = (f, t, harmonics, slope, phase = 0) => {
    let sum = 0
    for (let h = 1; h <= harmonics; h++) sum += Math.sin(TAU * (h * f * t + h * phase)) / h ** slope
    return sum
  }
  const crisp = (speed) => {
    let low = 0
    return () => {
      const x = 2 * roll() - 1
      low += speed * (x - low)
      return x - low
    }
  }

  const pad = (start, notes) => {
    for (const note of notes) {
      for (const side of [-1, 1]) {
        const f = hz(note) * (1 + 0.0028 * side)
        const phase = roll()
        const pumped = (t) => 1 - 0.35 * Math.exp(-(t % 1) / 0.11)
        play(start, 2.06, (t, u) => 0.017 * tone(f, t, 8, 1.55, phase) * Math.min(1, t / 0.06, (1 - u) / 0.03) * pumped(t), 0.75 * side)
      }
    }
  }
  const bass = (start, note) => play(start, 0.24, (t, u) => 0.12 * tone(hz(note), t, 7, 1.25) * Math.min(1, t / 0.004, (1 - u) / 0.08) * Math.exp(-5 * t))
  const bell = (start, note, pan) => {
    const f = hz(note)
    play(start, 0.5, (t) => 0.05 * Math.sin(TAU * f * t + 1.6 * Math.exp(-9 * t) * Math.sin(TAU * 3 * f * t)) * Math.min(1, t / 0.003) * Math.exp(-7 * t), pan)
  }
  const kick = (start) => play(start, 0.3, (t) => 0.42 * Math.sin(TAU * (47 * t + 5.2 * (1 - Math.exp(-32 * t)))) * Math.exp(-11 * t))
  const snare = (start) => {
    const rattle = crisp(0.22)
    play(start, 0.22, (t) => 0.15 * rattle() * Math.exp(-19 * t) + 0.15 * Math.sin(TAU * 188 * t) * Math.exp(-26 * t))
  }
  const hat = (start, gain, open) => {
    const metal = crisp(0.75)
    play(start, open ? 0.2 : 0.06, (t) => gain * metal() * Math.exp(-(open ? 16 : 60) * t), 0.25)
  }

  const CHORDS = [[48, 55, 64, 67, 71], [50, 57, 62, 66, 69], [47, 54, 62, 66, 69], [52, 55, 59, 62, 67]]
  const BELLS = [0, 3, 1, 4, 2, 3, 1, 4]
  for (let bar = 0; bar < 8; bar++) {
    const start = 2 * bar
    const chord = CHORDS[bar % 4]
    pad(start, chord.slice(1))
    for (let eighth = 0; eighth < 8; eighth++) {
      const at = start + eighth / 4
      bass(at, chord[0] - 12 + (eighth === 6 ? 7 : 0))
      bell(at, chord[BELLS[eighth]] + 12, eighth % 2 === 1 ? 0.55 : -0.55)
      hat(at, eighth % 2 === 1 ? 0.085 : 0.055, eighth === 7)
    }
    ;[0, 1, 1.25].forEach((t) => kick(start + t))
    ;[0.5, 1.5].forEach((t) => snare(start + t))
  }
  for (const side of sides) {
    const air = crisp(0.5)
    for (let i = 0; i < SAMPLES; i++) side[i] += air() * (0.0035 + 0.012 * Math.exp(-45 * ((i / RATE) % 0.125)))
  }
  return sides
}

/** The tune's rounds put one after the other, each part as loud as the song says. */
function arrange(round, loudness) {
  return Float32Array.from(SONG.flatMap((part) => Array.from({ length: part.seconds * RATE }, (_, i) => part[loudness] * round[(part.from * RATE + i) % SAMPLES])))
}

const folder = process.argv[2]
if (folder === undefined) throw new Error('Say which folder to write the song to.')
mkdirSync(folder, { recursive: true })
const save = (name, x) => writeFileSync(join(folder, `${name}.f32`), Buffer.from(x.buffer))

const [left, right] = backing().map((side) => arrange(side, 'music'))
const loudest = left.reduce((top, v, i) => Math.max(top, Math.abs(v), Math.abs(right[i])), 0)
save('music', Float32Array.from({ length: 2 * left.length }, (_, i) => ((i % 2 === 0 ? left : right)[i >> 1] * 0.5) / loudest))
save('theirs', arrange(sing({ seed: 3, uneven: 0.8, mouth: 1, vibrato: 0.38, loose: 0 }), 'theirs'))
save('yours', arrange(sing({ seed: 40, uneven: 2.9, mouth: 0.985, vibrato: 0.22, loose: 0.012 }), 'yours'))
