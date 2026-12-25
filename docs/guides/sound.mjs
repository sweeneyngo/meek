// Sound for the guides: reading and writing it, turning it into pictures, and playing a vocal through settings.
import { execFile } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { promisify } from 'node:util'

export const RATE = 48000
export const run = promisify(execFile)

/** Both channels of a stereo file of 32-bit floats, the only kind meek writes. */
export function readWav(path) {
  const file = readFileSync(path)
  const at = file.indexOf('data') + 8
  const both = new Float32Array(file.buffer.slice(file.byteOffset + at))
  return [0, 1].map((side) => Float32Array.from({ length: both.length >> 1 }, (_, i) => both[2 * i + side]))
}

export function writeWav(path, [left, right]) {
  const data = Buffer.alloc(44 + left.length * 8)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + left.length * 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(3, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(RATE, 24)
  data.writeUInt32LE(RATE * 8, 28)
  data.writeUInt16LE(8, 32)
  data.writeUInt16LE(32, 34)
  data.write('data', 36)
  data.writeUInt32LE(left.length * 8, 40)
  left.forEach((value, i) => {
    data.writeFloatLE(value, 44 + 8 * i)
    data.writeFloatLE(right[i], 48 + 8 * i)
  })
  writeFileSync(path, data)
}

/** A clip for the page, with soft edges and a little headroom. */
export async function writeClip(path, sound, seconds) {
  const wav = `${path}.wav`
  writeWav(wav, sound)
  const soft = `volume=-3dB,afade=t=in:d=0.02,afade=t=out:st=${seconds - 0.15}:d=0.15`
  await run('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-af', soft, '-c:a', 'libmp3lame', '-b:a', '112k', path])
  rmSync(wav)
}

export const amp = (db) => 10 ** (db / 20)
export const add = (a, b) => a.map((side, c) => side.map((value, i) => value + b[c][i]))
export const cut = (sound, from, to) => sound.map((side) => side.slice(Math.round(from * RATE), Math.round(to * RATE)))

/* ---------- from sound to its frequencies ---------- */
const turns = new Map()
/** Points on a half circle, kept: every transform needs the same ones. */
function halfCircle(half) {
  if (!turns.has(half)) {
    const at = (wave) => Float64Array.from({ length: half }, (_, k) => wave((Math.PI * k) / half))
    turns.set(half, [at(Math.cos), at(Math.sin)])
  }
  return turns.get(half)
}

function shuffle(re, im) {
  const size = re.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i >= j) continue
    const [x, y] = [re[i], im[i]]
    re[i] = re[j]
    im[i] = im[j]
    re[j] = x
    im[j] = y
  }
}

/** In place. `back` undoes it, except for the length it leaves in every value. */
function fourier(re, im, back = false) {
  const size = re.length
  const way = back ? 1 : -1
  shuffle(re, im)
  for (let half = 1; half < size; half *= 2) {
    const [cos, sin] = halfCircle(half)
    for (let start = 0; start < size; start += 2 * half) {
      for (let k = 0; k < half; k++) {
        const a = start + k
        const b = a + half
        const s = way * sin[k]
        const x = re[b] * cos[k] - im[b] * s
        const y = re[b] * s + im[b] * cos[k]
        re[b] = re[a] - x
        im[b] = im[a] - y
        re[a] += x
        im[a] += y
      }
    }
  }
}

/** `sound` as if it were played in a room. Both sides of the room go through in one pass, as one complex signal. */
export function convolve(sound, [left, right]) {
  const size = 2 ** Math.ceil(Math.log2(sound.length + left.length))
  const [re, im, roomRe, roomIm] = [0, 1, 2, 3].map(() => new Float64Array(size))
  re.set(sound)
  roomRe.set(left)
  roomIm.set(right)
  fourier(re, im)
  fourier(roomRe, roomIm)
  for (let k = 0; k < size; k++) {
    const x = re[k] * roomRe[k] - im[k] * roomIm[k]
    im[k] = re[k] * roomIm[k] + im[k] * roomRe[k]
    re[k] = x
  }
  fourier(re, im, true)
  return [re, im].map((side) => Float32Array.from({ length: sound.length }, (_, i) => side[i] / size))
}

const LOWEST = 110
const HIGHEST = 13000
const WINDOW = 2048

/**
 * Sound as a picture: time across, low notes at the bottom, and one hex digit a dot for how loud it is there.
 * `top` is the level of the brightest dot, so that pictures side by side can share it.
 */
export function picture(sound, { columns, rows, top = null, depth = 58 }) {
  const mono = sound[0].map((value, i) => (value + sound[1][i]) / 2)
  const edges = Array.from({ length: rows + 1 }, (_, r) => LOWEST * (HIGHEST / LOWEST) ** (r / rows))
  const levels = Array.from({ length: rows }, () => new Float64Array(columns))
  for (let c = 0; c < columns; c++) {
    const from = Math.round(((c + 0.5) / columns) * mono.length) - WINDOW / 2
    const [re, im] = [new Float64Array(WINDOW), new Float64Array(WINDOW)]
    for (let i = 0; i < WINDOW; i++) re[i] = (mono[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW))
    fourier(re, im)
    const power = (k) => re[k] ** 2 + im[k] ** 2
    for (let r = 0; r < rows; r++) {
      const [low, high] = [edges[r], edges[r + 1]].map((hz) => (hz / RATE) * WINDOW)
      let most = power(Math.round((low + high) / 2))
      for (let k = Math.ceil(low); k < high; k++) most = Math.max(most, power(k))
      // Tilted by 3 dB an octave, so that a voice's highs can be seen beside its lows.
      levels[r][c] = 10 * Math.log10(most + 1e-9) + 3 * Math.log2(edges[r] / 1000)
    }
  }
  const brightest = top ?? Math.max(...levels.map((row) => Math.max(...row)))
  const digit = (db) => Math.round(15 * Math.min(1, Math.max(0, 1 - (brightest - db) / depth))).toString(16)
  const dots = levels.toReversed().map((row) => Array.from(row, digit).join(''))
  return { columns, rows, top: brightest, dots: dots.join('') }
}

/** How loud some bands of a sound are, in dB, a hundred times a second. Both channels go through as one signal. */
export function loudnessIn(bands, [left, right]) {
  const hop = RATE / 100
  const curves = bands.map(() => new Float64Array(Math.floor(left.length / hop) + 1))
  for (let at = 0; at < curves[0].length; at++) {
    const [re, im] = [new Float64Array(WINDOW), new Float64Array(WINDOW)]
    for (let i = 0; i < WINDOW; i++) {
      const j = at * hop + i - WINDOW / 2
      const soft = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW)
      re[i] = (left[j] ?? 0) * soft
      im[i] = (right[j] ?? 0) * soft
    }
    fourier(re, im)
    bands.forEach(([low, high], b) => {
      let sum = 1e-12
      for (let k = Math.ceil((low / RATE) * WINDOW); k <= (high / RATE) * WINDOW; k++) {
        const mirror = WINDOW - k
        sum += (re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2) / 2
      }
      curves[b][at] = 10 * Math.log10(sum)
    })
  }
  return curves
}

/* ---------- how far two sounds are apart ---------- */
const EDGES = Array.from({ length: 13 }, (_, i) => 90 * (15000 / 90) ** (i / 12))

/** How loud a sound is in twelve bands, over and over: first what is in the middle, then what is at the sides. */
function cells([left, right]) {
  const size = 4096
  const hop = size / 2
  const middle = left.map((value, i) => (value + right[i]) / 2)
  const sides = left.map((value, i) => (value - right[i]) / 2)
  const bins = EDGES.map((hz) => Math.ceil((hz / RATE) * size))
  const out = [[], []]
  for (let at = 0; at + size <= left.length; at += hop) {
    // Both at once: the middle as the real half of the signal, the sides as the other.
    const [re, im] = [new Float64Array(size), new Float64Array(size)]
    for (let i = 0; i < size; i++) {
      const soft = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)
      re[i] = middle[at + i] * soft
      im[i] = sides[at + i] * soft
    }
    fourier(re, im)
    const row = [new Float64Array(12), new Float64Array(12)]
    for (let b = 0; b < 12; b++) {
      for (let k = bins[b]; k < bins[b + 1]; k++) {
        const m = size - k
        row[0][b] += ((re[k] + re[m]) ** 2 + (im[k] - im[m]) ** 2) / 4
        row[1][b] += ((im[k] + im[m]) ** 2 + (re[m] - re[k]) ** 2) / 4
      }
    }
    row.forEach((bands, half) => out[half].push(bands))
  }
  return out
}

/** Each band over about a second. Two reverbs are never the same moment by moment, and nobody hears that. */
function steady(rows) {
  const reach = 12
  return rows.map((bands, t) =>
    bands.map((_, b) => {
      const near = rows.slice(Math.max(0, t - reach), t + reach + 1)
      return near.reduce((sum, row) => sum + row[b], 0) / near.length
    }),
  )
}

/**
 * How far one mix is from another in dB, once both are equally loud: in twelve bands, every twentieth of a second in the
 * middle, and over a second at the sides, where the reverb is. What is too quiet to hear in both doesn't count.
 */
export function distance(a, b) {
  const [mine, theirs] = [a, b].map(cells).map(([middle, sides]) => [middle, steady(sides)])
  const total = (bands) => bands.reduce((sum, power) => sum + power, 0)
  const all = ([middle]) => middle.reduce((sum, bands) => sum + total(bands), 0)
  const gain = all(mine) / all(theirs)
  const levels = mine[0].map(total).sort((x, y) => x - y)
  const quiet = levels[Math.floor(levels.length * 0.95)] * 3e-4
  let [sum, count] = [0, 0]
  mine.forEach((half, h) =>
    half.forEach((bands, t) =>
      bands.forEach((power, i) => {
        const other = theirs[h][t][i] * gain
        if (Math.max(power, other) < quiet) return
        sum += Math.min(20, Math.abs(10 * Math.log10((power + 1e-14) / (other + 1e-14)))) ** 2
        count += 1
      }),
    ),
  )
  return Math.sqrt(sum / count)
}

/** Left against right, as a picture: what is the same in both is a line up the middle, and the rest spreads out. */
export function spread([left, right], { columns, rows }) {
  const counts = Array.from({ length: rows }, () => new Float64Array(columns))
  const middle = left.map((value, i) => (value + right[i]) / 2)
  const loud = Math.sqrt(middle.reduce((sum, value) => sum + value ** 2, 0) / middle.length) * 3 || 1
  middle.forEach((value, i) => {
    const side = ((left[i] - right[i]) / 2) * Math.sign(value || 1)
    const x = Math.floor(((side / loud) * 0.5 + 0.5) * columns)
    const y = rows - 1 - Math.floor((Math.abs(value) / loud) * rows)
    if (x >= 0 && x < columns && y >= 0) counts[y][x] += 1
  })
  const most = Math.log1p(Math.max(...counts.map((row) => Math.max(...row))))
  const digit = (count) => Math.round((15 * Math.log1p(count)) / most).toString(16)
  return { columns, rows, dots: counts.map((row) => Array.from(row, digit).join('')).join('') }
}

/* ---------- a vocal through settings, the way the page plays it (ui/src/graph.ts) ---------- */
/** The same filters as in crates/core/src/compare.rs. */
function filter({ kind, freq, gain, bw }) {
  const a = 10 ** (gain / 40)
  const w = (2 * Math.PI * freq) / RATE
  const [cos, sin] = [Math.cos(w), Math.sin(w)]
  if (kind.endsWith(' cut')) {
    const side = kind === 'low cut' ? 1 : -1
    const b = (1 + side * cos) / 2
    return { b: [b, -2 * side * b, b], a: [1 + sin * Math.SQRT1_2, -2 * cos, 1 - sin * Math.SQRT1_2] }
  }
  if (kind === 'bell') {
    const wide = sin * Math.sinh(((Math.LN2 / 2) * bw * w) / sin)
    return { b: [1 + wide * a, -2 * cos, 1 - wide * a], a: [1 + wide / a, -2 * cos, 1 - wide / a] }
  }
  const up = kind === 'high shelf' ? 1 : -1
  const slope = Math.sqrt(2 * a) * sin
  const [more, less] = [a + 1, a - 1]
  return {
    b: [
      a * (more + up * less * cos + slope),
      -2 * up * a * (less + up * more * cos),
      a * (more + up * less * cos - slope),
    ],
    a: [more - up * less * cos + slope, 2 * up * (less - up * more * cos), more - up * less * cos - slope],
  }
}

/** What some bands add up to at a frequency, in dB. */
export function response(bands, freq) {
  const w = (2 * Math.PI * freq) / RATE
  const power = ([x, y, z]) =>
    (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2
  return bands.map(filter).reduce((sum, { b, a }) => sum + 10 * Math.log10(power(b) / power(a)), 0)
}

export function equalise(sound, band) {
  const { b, a } = filter(band)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  return sound.map((x) => {
    const y = (b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0]
    ;[x2, x1, y2, y1] = [x1, x, y1, y]
    return y
  })
}

/**
 * EQ, then `curve` (the compressor and the volume moves, one value a millisecond), then the level with its sends
 * to a delay and to a reverb. `room` is how that reverb answers a single click.
 */
export function throughSettings(vocal, settings, curve, room) {
  const perStep = RATE / 1000
  const gain = (i) => {
    const step = Math.floor(i / perStep)
    const now = curve[step] ?? 1
    return now + ((curve[step + 1] ?? now) - now) * ((i % perStep) / perStep)
  }
  const dry = vocal
    .map((side) => settings.eq.reduce(equalise, side))
    .map((side) => side.map((value, i) => value * gain(i) * amp(settings.level)))
  let all = dry
  if (settings.delay) {
    const { ms, level, feedback } = settings.delay
    const step = Math.round((ms / 1000) * RATE)
    all = dry.map((side) => {
      const echo = new Float32Array(side.length)
      for (let i = step; i < side.length; i++) echo[i] = amp(level) * side[i - step] + amp(feedback) * echo[i - step]
      return side.map((value, i) => value + echo[i])
    })
  }
  if (settings.room) {
    const mono = dry[0].map((value, i) => ((value + dry[1][i]) / 2) * amp(settings.room.send))
    all = add(all, convolve(mono, room))
  }
  return all
}
