// What the guide "How meek works" shows of the demo song.
import { response, throughSettings, add, cut, picture } from './sound.mjs'
import { round } from './core.mjs'
import { read } from './words.mjs'

/** Eight seconds with a rest, a line and the start of the next, to see the music go. */
const TAKEN_APART = [5, 13]
/** Two lines of the chorus and the rests after them, to hear your vocal get closer. */
const HEARD = [33.6, 42.6]
/** Reverb and echoes from before the clip still ring in it. */
const LEAD_IN = 5

const READINGS = [
  { key: 'level', name: 'level' },
  { key: 'spread', name: 'swing' },
  { key: 'micro', name: 'evenness' },
  { key: 'presence_p10', name: 'presence' },
  { key: 'sib_peak', name: 'esses' },
  { key: 'tail_early', name: 'reverb' },
  { key: 'width', name: 'width' },
]
/** An echo this much sooner or later is still the same echo, in core's `delay`. */
const SAME_TIME = 0.05
/** Under this, core says there is nothing there. */
const NOTHING = -59.5

/* ---------- what it says, in words and notches ---------- */
/** Each reading beside the original's, and how many notches it is off: one notch is close enough. Null is not there. */
function readingsOf({ dynamics, space, delay }) {
  const rows = [...dynamics, ...space]
  const mine = READINGS.map(({ key, name }) => {
    const { orig, yours, diff, tol, status } = rows.find((row) => row.key === key)
    const none = yours === null || yours <= NOTHING
    return {
      name,
      unit: 'dB',
      original: round(orig, 1),
      yours: none ? null : round(orig + diff, 1),
      off: none ? null : diff / tol,
      ok: status === 'ok',
      // Presence and esses ask for nothing while the tone differs: that may be the voice.
      left: status === 'ok' && Math.abs(diff) >= tol,
    }
  })
  const [from, to] = [delay.orig.ms, delay.yours?.ms ?? null]
  const off = to === null ? null : (to / from - 1) / SAME_TIME
  return [...mine, { name: 'delay', unit: 'ms', original: from, yours: to, off, ok: delay.status === 'ok' }]
}

const signed = (x) => (x > 0 ? '+' : '') + x.toFixed(1)
const hz = (freq) => (freq < 1000 ? `${Math.round(freq)} Hz` : `${(freq / 1000).toFixed(2)} kHz`)
const SAID = {
  eq: (bands) => bands.map(({ kind, freq, gain }) => `${kind} ${hz(freq)} ${signed(gain)} dB`).join(', '),
  comp: ({ threshold, ratio }) => `${threshold.toFixed(1)} dB, ${ratio.toFixed(1)}:1`,
  room: ({ decay, send }) => `${decay.toFixed(2)} s at ${send.toFixed(1)} dB`,
  delay: ({ ms, level, feedback }) => `${ms} ms at ${level.toFixed(1)} dB, ${feedback.toFixed(1)} dB a repeat`,
  level: (level) => `${signed(level)} dB`,
}
/** One unit's settings in a few words. */
export function said(settings, unit) {
  const now = settings[unit]
  return now === null || now.length === 0 ? 'nothing to do' : SAID[unit](now)
}

/** What the demo's original was really mixed with, read out of the test that mixes it. */
function mixedWith() {
  const test = read('crates/cli/tests/serve.rs').split('fn write_the_demo_song()')[1]
  const number = String.raw`(-?[\d.]+)`
  const find = (pattern) => {
    const found = new RegExp(pattern).exec(test)
    if (!found) throw new Error(`write_the_demo_song no longer has ${pattern}`)
    return found.slice(1).map(Number)
  }
  const [freq, gain] = find(String.raw`freq: ${number},\s*gain: ${number}`)
  const [threshold, ratio, level] = find(String.raw`\), ${number}, ${number}\), ${number}\);`)
  const [seconds, echo, feedback] = find(String.raw`delay\(&sung, ${number}, ${number}, ${number}\)`)
  const [decay, send, , highs] = find(String.raw`reverb\(&sung, ${number}, ${number}, ${number}, ${number}\)`)
  const settings = {
    eq: [{ kind: 'high shelf', freq, gain }],
    comp: { threshold, ratio },
    level,
    room: { decay, send },
    delay: { ms: seconds * 1000, level: echo, feedback },
  }
  const words = Object.fromEntries(Object.keys(settings).map((unit) => [unit, said(settings, unit)]))
  return { ...words, room: `${words.room}, highs ${signed(highs)} dB` }
}

/** The EQ as a line from 40 Hz to 18 kHz, with as many points as num.js says. */
export const drawn = (bands) => Array.from({ length: 72 }, (_, i) => round(response(bands, 40 * 450 ** (i / 71)), 2))

/** A curve in `count` steps, each the `pick` of its stretch. */
const inSteps = (curve, count, pick) =>
  Array.from({ length: count }, (_, i) => {
    const part = curve.subarray(Math.floor((i / count) * curve.length), Math.floor(((i + 1) / count) * curve.length))
    return Math.round(part.reduce((a, b) => pick(a, b)))
  })

/** The original, the music, and what is left of one without the other: pictures of the same eight seconds. */
function threePictures({ original, music, left }) {
  const size = { columns: 320, rows: 64 }
  const whole = picture(cut(original, ...TAKEN_APART), size)
  const beside = (sound) => picture(cut(sound, ...TAKEN_APART), { ...size, top: whole.top })
  return { original: whole, music: beside(music), voice: beside(left) }
}

/** How far a real render of the last step is from what meek expected of it. */
function compareWithRender(expected, measured) {
  const gaps = measured.map((reading, i) => ({
    notches: Math.abs(reading.off - expected[i].off),
    db: Math.abs(reading.yours - expected[i].yours),
    unit: reading.unit,
  }))
  const lost = measured.find((reading, i) => (reading.off === null) !== (expected[i].off === null))
  if (lost) throw new Error(`only one of a real render and what meek expected has a ${lost.name}`)
  const worst = Math.max(...gaps.map((gap) => gap.notches))
  if (worst >= 1) throw new Error(`a real render is ${worst.toFixed(1)} notches from what meek expected`)
  return round(Math.max(...gaps.filter((gap) => gap.unit === 'dB').map((gap) => gap.db)), 1)
}

/** Your vocal with the music at every step, as clips. Each is played from a little before, so that its reverb is there. */
function heardAt({ sounds, rig, start, steps }) {
  const [from, to] = [HEARD[0] - LEAD_IN, HEARD[1]]
  const [backing, mine] = [sounds.music, sounds.vocal].map((sound) => cut(sound, from, to))
  return [start, ...steps].map(({ settings, gain }) =>
    add(backing, throughSettings(mine, settings, gain.subarray(from * 1000), rig.room(settings))),
  )
}

/** Whether a step leaves every knob where the one before it had it. */
const isStill = (now, before) => JSON.stringify(now) === JSON.stringify(before)

export async function showHow(song) {
  const { sounds, start, steps, measured, clip } = song
  const readings = steps.map(({ report }) => readingsOf(report))
  const real = readingsOf(measured.report)
  const inClip = [LEAD_IN, LEAD_IN + HEARD[1] - HEARD[0]]
  await Promise.all([
    clip('apart-original', sounds.original, TAKEN_APART),
    clip('apart-music', sounds.music, TAKEN_APART),
    clip('apart-voice', sounds.left, TAKEN_APART),
    clip('heard-original', sounds.original, HEARD),
    ...heardAt(song).map((mix, i) => clip(`heard-${i}`, mix, inClip)),
  ])
  return {
    parts: threePictures(sounds),
    partsSeconds: TAKEN_APART[1] - TAKEN_APART[0],
    leftover: Math.round(song.leftover),
    song: {
      seconds: song.seconds,
      sections: song.sections.map(([a, b, name]) => [a, b, name.toLowerCase()]),
      lines: song.phrases.map(([a, b]) => [round(a, 2), round(b, 2)]),
      original: inSteps(song.rig.original, 480, Math.max),
      yours: inSteps(start.loud, 480, Math.max),
    },
    start: readingsOf(start.report),
    steps: steps.map(({ unit, settings, taken }, i) => ({
      unit,
      said: said(settings, unit),
      settings,
      still: isStill(settings, steps[i - 1]?.settings),
      readings: readings[i],
      curve: drawn(settings.eq),
      taken: inSteps(taken, 40, Math.min),
    })),
    measured: real,
    apart: compareWithRender(readings.at(-1), real),
    mixedWith: mixedWith(),
  }
}
