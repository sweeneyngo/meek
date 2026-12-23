// Ten ways the original could have been mixed, from the demo's dry singer. All of them come out as stereo sound.
import { RATE, add, amp, convolve, equalise } from './sound.mjs'

const db = (power) => 10 * Math.log10(Math.max(power, 1e-14))
const STEP = RATE / 1000
const both = (sound, change) => sound.map((side) => change(side))
const scaled = (sound, gain) => both(sound, (side) => side.map((value) => value * amp(gain)))

/** The same numbers every time, as a bell curve. */
function dice(seed) {
  let s = seed
  const flat = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (((t ^ (t >>> 14)) >>> 0) + 1) / 4294967297
  }
  return () => Math.sqrt(-2 * Math.log(flat())) * Math.cos(2 * Math.PI * flat())
}

/* ---------- what a mixer reaches for ---------- */
const eq = (sound, ...bands) =>
  both(sound, (side) => bands.map(([kind, freq, gain, bw = 1]) => ({ kind, freq, gain, bw })).reduce(equalise, side))

/** How loud a voice gets: its 99.5th percentile, in dB. */
function peakOf([side]) {
  const power = side.filter((_, i) => i % 7 === 0).map((value) => value * value)
  return db(power.sort()[Math.floor(power.length * 0.995)])
}

/** What a compressor takes off, in dB, one value a millisecond. The threshold is so many dB below the peaks. */
function squeeze(sound, { below, ratio, attack = 5, release = 80 }) {
  const threshold = peakOf(sound) - below
  const steps = new Float32Array(Math.floor(sound[0].length / STEP))
  const [quick, slow] = [Math.exp(-1 / attack), Math.exp(-1 / release)]
  let now = 0
  for (let j = 0; j < steps.length; j++) {
    let power = 0
    for (const side of sound) for (let i = j * STEP; i < (j + 1) * STEP; i++) power += side[i] ** 2
    const want = Math.min(0, (threshold - db(power / (2 * STEP))) * (1 - 1 / ratio))
    const hold = want < now ? quick : slow
    now = hold * now + (1 - hold) * want
    steps[j] = now
  }
  return steps
}
const ride = (sound, steps) =>
  both(sound, (side) => side.map((value, i) => value * amp(steps[Math.min(steps.length - 1, Math.floor(i / STEP))])))
const compress = (sound, how) => ride(sound, squeeze(sound, how))

/** A hall for one side of the reverb: noise that dies away, darker than what goes in. */
function hall(seconds, seed) {
  const roll = dice(seed)
  const length = Math.round(RATE * Math.min(3 * seconds, 4))
  const noise = Float32Array.from({ length }, (_, i) =>
    i < 0.02 * RATE ? 0 : roll() * Math.exp((-6.91 * i) / RATE / seconds),
  )
  const size = Math.sqrt(noise.reduce((sum, value) => sum + value * value, 0))
  const [dark] = eq([noise.map((value) => value / size)], ['high shelf', 3000, -4])
  return dark
}
const reverb = (sound, send, seconds = 1.4) =>
  scaled(
    convolve(
      sound[0].map((value, i) => (value + sound[1][i]) / 2),
      [hall(seconds, 1), hall(seconds, 2)],
    ),
    send,
  )

function echo(sound, { ms, level, feedback }) {
  const step = Math.round(ms * STEP)
  return both(sound, (side) => {
    const out = new Float32Array(side.length)
    for (let i = step; i < side.length; i++) out[i] = amp(level) * side[i - step] + amp(feedback) * out[i - step]
    return out
  })
}

/** 1 inside some stretches of the song and 0 outside, with soft edges. */
function during(length, stretches) {
  const soft = 0.02
  const inside = (at) => stretches.some(([from, to]) => at >= from && at < to)
  const out = new Float32Array(length)
  let now = 0
  for (let i = 0; i < length; i++) {
    const step = 1 / (soft * RATE)
    now = Math.min(1, Math.max(0, now + (inside(i / RATE) ? step : -step)))
    out[i] = now
  }
  return out
}
/** The last word of every line, in seconds: the half second before a rest. */
function lastWords([side]) {
  const step = RATE / 100
  const sung = Array.from({ length: Math.ceil(side.length / step) }, (_, j) =>
    side.subarray(j * step, (j + 1) * step).some((value) => Math.abs(value) > 1e-4),
  )
  const isLast = (j) =>
    sung.slice(Math.max(0, j - 49), j + 1).every(Boolean) && !sung.slice(j + 1, j + 51).includes(true)
  return sung.flatMap((_, j) => (isLast(j) ? [[(j + 1) / 100 - 0.5, (j + 1) / 100]] : []))
}
const faded = (sound, curve, out = false) =>
  both(sound, (side) => side.map((value, i) => value * (out ? 1 - curve[i] : curve[i])))

/** Distortion, worked out at four times the rate so that it adds no false tones. Both sides are the same here. */
function drive([side], by) {
  const [TIMES, REACH] = [4, 16]
  const middle = TIMES * REACH
  /** What lies between two samples, and nothing over the highest tone they can carry. */
  const lowpass = Float64Array.from({ length: 2 * middle + 1 }, (_, j) => {
    const x = (j - middle) / TIMES
    return (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / REACH))
  })
  const peak = side.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  const most = Math.tanh(amp(by))
  const bent = new Float32Array(side.length * TIMES)
  for (let m = 0; m < bent.length; m++) {
    const [i, place] = [Math.floor(m / TIMES), m % TIMES]
    let sum = 0
    for (let k = Math.max(-REACH + 1, -i); k <= Math.min(REACH, side.length - 1 - i); k++) {
      sum += side[i + k] * lowpass[middle + place - k * TIMES]
    }
    bent[m] = (Math.tanh((sum / peak) * amp(by)) / most) * peak
  }
  const out = side.map((_, i) => {
    const at = i * TIMES
    let sum = 0
    for (let n = Math.max(-middle, -at); n <= Math.min(middle, bent.length - 1 - at); n++) {
      sum += bent[at + n] * lowpass[middle + n]
    }
    return sum / TIMES
  })
  return [out, out]
}

/** Only what a phone lets through, and pushed a little. */
function phone(sound) {
  const pass = (type, freq) => (side) => {
    const w = (2 * Math.PI * freq) / RATE
    const [cos, wide] = [Math.cos(w), Math.sin(w) / Math.SQRT2]
    const high = type === 'high' ? 1 : -1
    const [b0, b1] = [(1 + high * cos) / 2, -high * (1 + high * cos)]
    let [x1, x2, y1, y2] = [0, 0, 0, 0]
    return side.map((x) => {
      const y = (b0 * x + b1 * x1 + b0 * x2 + 2 * cos * y1 - (1 - wide) * y2) / (1 + wide)
      ;[x2, x1, y2, y1] = [x1, x, y1, y]
      return y
    })
  }
  const steps = [pass('high', 450), pass('high', 450), pass('low', 2800), pass('low', 2800)]
  const [side] = sound
  const thin = steps.reduce((now, step) => step(now), side)
  return scaled(drive([thin], 9), 3)
}

/** A copy that is a little off in pitch and late, as when a line is sung twice. */
function double([side], cents, ms) {
  const rate = 2 ** (cents / 1200)
  const grain = Math.round(0.06 * RATE)
  return side.map((_, i) => {
    let sum = 0
    for (const half of [0, 0.5]) {
      const phase = ((((i * (1 - rate)) / grain + half) % 1) + 1) % 1
      const at = i - ms * STEP - phase * grain
      const from = Math.floor(at)
      const value = (side[from] ?? 0) + ((side[from + 1] ?? 0) - (side[from] ?? 0)) * (at - from)
      sum += value * Math.sin(Math.PI * phase) ** 2
    }
    return sum
  })
}

/** Turns esses down when they get loud. */
function deess(sound) {
  const low = eq(sound, ['high shelf', 5500, -24])
  const high = both(sound, (side) => side).map((side, c) => side.map((value, i) => value - low[c][i]))
  return add(low, compress(high, { below: 14, ratio: 5, attack: 1, release: 50 }))
}

/* ---------- the ten ---------- */
const [VERSE, CHORUS] = [[[8, 24]], [[24, 40], [48, 64]]] // prettier-ignore
const AIR = ['high shelf', 5000, 5]
const textbook = (dry) => compress(eq(dry, AIR), { below: 12, ratio: 4 })
const roomy = (voice) => add(voice, reverb(voice, -11))
/** The textbook mix, with the last word of every line sent to an echo. */
function withThrows(dry, how) {
  const voice = textbook(dry)
  return add(roomy(voice), echo(faded(voice, during(voice[0].length, lastWords(dry))), how))
}

/** `is` is the chain as the style guide writes one: `|` for the next step, `+` beside, `>` for a send. */
export const CHAINS = [
  { name: 'textbook', is: 'eq | comp > verb', make: (dry) => roomy(textbook(dry)) },
  {
    name: 'two compressors',
    is: 'eq | comp | comp > verb',
    make: (dry) =>
      roomy(
        compress(compress(eq(dry, AIR), { below: 8, ratio: 4, attack: 1, release: 40 }), {
          below: 14,
          ratio: 2,
          attack: 20,
          release: 250,
        }),
      ),
  },
  {
    name: 'parallel compression',
    is: 'eq | dry + comp > verb',
    make: (dry) => {
      const bright = eq(dry, AIR)
      const crushed = compress(bright, { below: 24, ratio: 10, attack: 1, release: 60 })
      return roomy(add(bright, scaled(crushed, peakOf(bright) - peakOf(crushed) - 3)))
    },
  },
  {
    name: 'four EQs, a de-esser',
    is: 'eq | eq | comp | eq | eq | deess > verb',
    make: (dry) =>
      roomy(
        deess(
          eq(
            compress(eq(dry, ['bell', 300, -4], ['bell', 1100, -2.5, 0.7]), { below: 12, ratio: 4 }),
            ['bell', 3200, 3],
            ['high shelf', 9000, 5],
          ),
        ),
      ),
  },
  {
    name: 'doubled chorus',
    is: 'eq | comp | double in the chorus > verb',
    make: (dry) => {
      const voice = textbook(dry)
      const copies = [double(voice, 11, 18), double(voice, -11, 29)]
      return add(roomy(voice), faded(scaled(copies, -5), during(voice[0].length, CHORUS)))
    },
  },
  {
    name: 'wet chorus, dry verse',
    is: 'eq | comp > verb, louder and longer in the chorus',
    make: (dry) => {
      const voice = textbook(dry)
      const inChorus = during(voice[0].length, CHORUS)
      const [verse, chorus] = [faded(voice, inChorus, true), faded(voice, inChorus)]
      return add(add(voice, reverb(verse, -24)), reverb(chorus, -7, 2.2))
    },
  },
  {
    name: 'echo on last words',
    is: 'eq | comp > verb > echo on the last word of a line',
    make: (dry) => withThrows(dry, { ms: 375, level: -8, feedback: -8 }),
  },
  {
    name: 'loud echo on last words',
    is: 'eq | comp > verb > echo on the last word, 3 dB louder and longer',
    make: (dry) => withThrows(dry, { ms: 375, level: -5, feedback: -5 }),
  },
  {
    name: 'phone voice in the verse',
    is: 'eq | comp | phone in the verse > verb',
    make: (dry) => {
      const voice = textbook(dry)
      const inVerse = during(voice[0].length, VERSE)
      return roomy(add(faded(voice, inVerse, true), faded(phone(voice), inVerse)))
    },
  },
  {
    name: 'an amp on everything',
    is: 'eq | comp | amp | eq > verb',
    make: (dry) => roomy(eq(drive(textbook(dry), 16), ['high shelf', 5500, -6])),
  },
]
