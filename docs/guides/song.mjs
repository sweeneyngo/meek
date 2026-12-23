// Takes the demo song apart for the guide "How meek works". Everything in it comes from meek itself.
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRig } from '../../ui/src/rig.ts'
import { add, cut, picture, readWav, response, run, throughSettings, writeClip, writeWav } from './sound.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DEMO = join(ROOT, 'target/demo')
const WORK = join(ROOT, 'target/guides')
const NAME = 'demo'

/** Eight seconds with a rest, a line and the start of the next, to see the music go. */
const TAKEN_APART = [5, 13]
/** Two lines of the chorus and the rests after them, to hear your vocal get closer. */
const HEARD = [33.6, 42.6]
/** Reverb and echoes from before the clip still ring in it. */
const LEAD_IN = 5

const OFF = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }
/** The order core works in, twice over. If it changes there, this guide has to change too: `readSong` checks. */
const ORDER = ['delay', 'room', 'eq', 'comp', 'level']
const PASSES = 2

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

const round = (x, digits) => Number(x.toFixed(digits))
const signed = (x) => (x > 0 ? '+' : '') + x.toFixed(1)

/* ---------- asking meek ---------- */
/** Runs the program with a folder of its own, never with your songs. */
const meek = (home, ...args) =>
  run(join(ROOT, 'target/release/meek'), args, { env: { ...process.env, MEEK_HOME: join(WORK, home) } })

/** Core in the browser's version, with one vocal open in it. */
async function openRig(path) {
  const wasm = readFileSync(join(ROOT, 'ui/src/meek.wasm'))
  const core = await loadRig(wasm)
  const rig = readFileSync(path)
  const { floats: original } = core.open(rig.buffer.slice(rig.byteOffset, rig.byteOffset + rig.length))
  const ask = (question) => core.ask(question)
  function play(settings) {
    const { value, floats } = ask({ ask: 'play', settings })
    const milliseconds = floats.length - 3 * value.frames
    const curve = (i) => floats.subarray(milliseconds + i * value.frames, milliseconds + (i + 1) * value.frames)
    return { report: value.report, gain: floats.subarray(0, milliseconds), loud: curve(0), taken: curve(2) }
  }
  function room(settings) {
    if (!settings.room) return null
    const { floats } = ask({ ask: 'impulse', room: settings.room })
    return [floats.subarray(0, floats.length / 2), floats.subarray(floats.length / 2)]
  }
  return {
    original,
    play,
    room,
    solve: (settings, unit) => ask({ ask: 'solve', settings, unit }).value,
    recipe: () => ask({ ask: 'recipe' }).value,
  }
}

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
    }
  })
  const [from, to] = [delay.orig.ms, delay.yours?.ms ?? null]
  const off = to === null ? null : (to / from - 1) / SAME_TIME
  return [...mine, { name: 'delay', unit: 'ms', original: from, yours: to, off, ok: delay.status === 'ok' }]
}

const hz = (freq) => (freq < 1000 ? `${Math.round(freq)} Hz` : `${(freq / 1000).toFixed(2)} kHz`)
const SAID = {
  eq: (bands) => bands.map(({ kind, freq, gain }) => `${kind} ${hz(freq)} ${signed(gain)} dB`).join(', '),
  comp: ({ threshold, ratio }) => `${threshold.toFixed(1)} dB, ${ratio.toFixed(1)}:1`,
  room: ({ decay, send }) => `${decay.toFixed(2)} s at ${send.toFixed(1)} dB`,
  delay: ({ ms, level, feedback }) => `${ms} ms at ${level.toFixed(1)} dB, ${feedback.toFixed(1)} dB a repeat`,
  level: (level) => `${signed(level)} dB`,
}
function said(settings, unit) {
  const now = settings[unit]
  return now === null || now.length === 0 ? 'nothing to do' : SAID[unit](now)
}

/** What the demo's original was really mixed with, read out of the test that mixes it. */
function mixedWith() {
  const test = readFileSync(join(ROOT, 'crates/cli/tests/serve.rs'), 'utf8').split('fn write_the_demo_song()')[1]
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
const drawn = (bands) => Array.from({ length: 72 }, (_, i) => round(response(bands, 40 * 450 ** (i / 71)), 2))

/** A curve in `count` steps, each the `pick` of its stretch. */
const inSteps = (curve, count, pick) =>
  Array.from({ length: count }, (_, i) => {
    const part = curve.subarray(Math.floor((i / count) * curve.length), Math.floor(((i + 1) / count) * curve.length))
    return Math.round(part.reduce((a, b) => pick(a, b)))
  })

/* ---------- the guide's data and its sounds ---------- */
/** The original, the music, and what is left of one without the other: pictures of the same eight seconds. */
function threePictures(original, music, voice) {
  const size = { columns: 320, rows: 64 }
  const whole = picture(original, size)
  const beside = { ...size, top: whole.top }
  return { original: whole, music: picture(music, beside), voice: picture(voice, beside) }
}

/** Your vocal, one unit after another, in core's own order. */
function setUnitByUnit(rig) {
  const steps = []
  let settings = OFF
  for (let pass = 0; pass < PASSES; pass++) {
    for (const unit of ORDER) {
      settings = rig.solve(settings, unit)
      const { report, taken } = rig.play(settings)
      steps.push({
        unit,
        said: said(settings, unit),
        settings,
        readings: readingsOf(report),
        curve: drawn(settings.eq),
        taken: inSteps(taken, 40, Math.min),
      })
    }
  }
  if (JSON.stringify(settings) !== JSON.stringify(rig.recipe())) {
    throw new Error(
      "core no longer sets the units in this guide's order: compare ORDER and PASSES with `targets` in recipe.rs",
    )
  }
  return steps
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

export async function readSong(site) {
  rmSync(WORK, { recursive: true, force: true })
  mkdirSync(WORK, { recursive: true })
  const demo = (file) => join(DEMO, file)
  const { duration, sections, phrases } = JSON.parse(readFileSync(demo('song.json'), 'utf8'))
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const names = sections.map(([from, , name]) => `${clock(from)} ${name}`).join(', ')
  const files = ['--full', demo('original.wav'), '--inst', demo('inst.wav')]
  const left = join(WORK, 'left.wav')
  // Once with the two files most people have, and once with the singer's own track, as on the hosted page.
  const listening = [
    meek('two-files', 'reference', NAME, ...files, '--save-vocal', left),
    meek('own-track', 'reference', NAME, ...files, '--stem', demo('voice.wav'), '--sections', names),
  ]

  const [original, music, vocal] = ['original', 'inst', 'vocal'].map((name) => readWav(demo(`${name}.wav`)))
  const rig = await openRig(demo('rig.bin'))
  const bare = rig.play(OFF)
  const steps = setUnitByUnit(rig)
  const { settings, readings } = steps.at(-1)
  const render = join(WORK, 'render.wav')
  writeWav(render, throughSettings(vocal, settings, rig.play(settings).gain, rig.room(settings)))
  await Promise.all(listening)
  const checking = meek('own-track', 'check', NAME, '--vocal', render)

  const sounds = join(site, 'sound')
  mkdirSync(sounds, { recursive: true })
  const clip = (name, sound, [from, to]) => writeClip(join(sounds, `${name}.mp3`), sound, to - from)
  const apart = [original, music, readWav(left)].map((sound) => cut(sound, ...TAKEN_APART))
  const [from, to] = [HEARD[0] - LEAD_IN, HEARD[1]]
  const [backing, mine] = [music, vocal].map((sound) => cut(sound, from, to))
  const heard = [{ settings: OFF }, ...steps].map((step) => {
    const { gain } = rig.play(step.settings)
    const mix = add(backing, throughSettings(mine, step.settings, gain.subarray(from * 1000), rig.room(step.settings)))
    return cut(mix, LEAD_IN, to - from)
  })
  await Promise.all([
    checking,
    ...['original', 'music', 'voice'].map((name, i) => clip(`apart-${name}`, apart[i], TAKEN_APART)),
    clip('heard-original', cut(original, ...HEARD), HEARD),
    ...heard.map((mix, i) => clip(`heard-${i}`, mix, HEARD)),
  ])

  const measured = readingsOf((await openRig(join(WORK, 'own-track/songs', NAME, 'rig.bin'))).play(OFF).report)
  const { profile } = JSON.parse(readFileSync(join(WORK, 'two-files/songs', NAME, 'reference.json'), 'utf8'))
  return {
    parts: threePictures(...apart),
    partsSeconds: TAKEN_APART[1] - TAKEN_APART[0],
    leftover: Math.round(profile.bleed),
    song: {
      seconds: duration,
      sections: sections.map(([a, b, name]) => [a, b, name.toLowerCase()]),
      lines: phrases.map(([a, b]) => [round(a, 2), round(b, 2)]),
      original: inSteps(rig.original, 480, Math.max),
      yours: inSteps(bare.loud, 480, Math.max),
    },
    start: readingsOf(bare.report),
    steps,
    measured,
    apart: compareWithRender(readings, measured),
    mixedWith: mixedWith(),
  }
}
