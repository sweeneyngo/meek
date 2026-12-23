// The demo song for the guides: its sounds, core with your vocal open in it, and every step of what meek does to it.
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { loadRig } from '../../ui/src/rig.ts'
import { cut, readWav, run, throughSettings, writeClip, writeWav } from './sound.mjs'
import { ROOT } from './words.mjs'

const DEMO = join(ROOT, 'target/demo')
const WORK = join(ROOT, 'target/guides')
const NAME = 'demo'

export const OFF = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }
/** The order core works in, twice over. If it changes there, the guides have to change too: `setUnitByUnit` checks. */
const ORDER = ['delay', 'room', 'eq', 'comp', 'level']
const PASSES = 2

export const round = (x, digits) => Number(x.toFixed(digits))
const fromJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

/* ---------- asking meek ---------- */
/** Runs the program with a folder of its own, never with your songs. */
const meek = (home, ...args) =>
  run(join(ROOT, 'target/release/meek'), args, { env: { ...process.env, MEEK_HOME: join(WORK, home) } })
const madeBy = (home, file) => join(WORK, home, 'songs', NAME, file)

/** Core in the browser's version, with one vocal open in it. */
async function openRig(path) {
  const core = await loadRig(readFileSync(join(ROOT, 'ui/src/meek.wasm')))
  const rig = readFileSync(path)
  const { floats: original } = core.open(rig.buffer.slice(rig.byteOffset, rig.byteOffset + rig.length))
  /**
   * What a check would read after these settings. Curves are in dB, a hundred a second: how loud the voice is, how loud
   * it gets to the compressor, and what that takes off. `gain` has a thousand a second.
   */
  function play(settings) {
    const { value, floats } = core.ask({ ask: 'play', settings })
    const milliseconds = floats.length - 3 * value.frames
    const curve = (i) => floats.subarray(milliseconds + i * value.frames, milliseconds + (i + 1) * value.frames)
    return { ...value, gain: floats.subarray(0, milliseconds), loud: curve(0), heard: curve(1), taken: curve(2) }
  }
  function room(settings) {
    if (!settings.room) return null
    const { floats } = core.ask({ ask: 'impulse', room: settings.room })
    return [floats.subarray(0, floats.length / 2), floats.subarray(floats.length / 2)]
  }
  return {
    original,
    play,
    room,
    solve: (settings, unit) => core.ask({ ask: 'solve', settings, unit }).value,
    recipe: () => core.ask({ ask: 'recipe' }).value,
  }
}

/** Your vocal, one unit after another, in core's own order. */
function setUnitByUnit(rig) {
  const steps = []
  let settings = OFF
  for (let pass = 0; pass < PASSES; pass++) {
    for (const unit of ORDER) {
      settings = rig.solve(settings, unit)
      steps.push({ unit, settings, ...rig.play(settings) })
    }
  }
  if (JSON.stringify(settings) !== JSON.stringify(rig.recipe())) {
    throw new Error(
      "core's recipe no longer comes out like these steps: compare ORDER and PASSES with `targets` in recipe.rs",
    )
  }
  return steps
}

/** Everything the guides show of the demo song. `site` is where the clips go. */
export async function openSong(site) {
  rmSync(WORK, { recursive: true, force: true })
  mkdirSync(WORK, { recursive: true })
  mkdirSync(join(site, 'sound'), { recursive: true })
  const demo = (file) => join(DEMO, file)
  const { duration, sections, phrases } = fromJson(demo('song.json'))
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const names = sections.map(([from, , name]) => `${clock(from)} ${name}`).join(', ')
  const files = ['--full', demo('original.wav'), '--inst', demo('inst.wav')]
  const left = join(WORK, 'left.wav')
  // Once with the two files most people have, and once with the singer's own track, as on the hosted page.
  const listening = [
    meek('two-files', 'reference', NAME, ...files, '--save-vocal', left),
    meek('own-track', 'reference', NAME, ...files, '--stem', demo('voice.wav'), '--sections', names),
  ]

  const [original, music, vocal, voice] = ['original', 'inst', 'vocal', 'voice'].map((name) =>
    readWav(demo(`${name}.wav`)),
  )
  const rig = await openRig(demo('rig.bin'))
  const steps = setUnitByUnit(rig)
  const through = (settings) => throughSettings(vocal, settings, rig.play(settings).gain, rig.room(settings))
  const set = through(steps.at(-1).settings)
  const render = join(WORK, 'render.wav')
  writeWav(render, set)
  await Promise.all(listening)
  await meek('own-track', 'check', NAME, '--vocal', render)
  const checked = await openRig(madeBy('own-track', 'rig.bin'))
  const { spans, tempo } = fromJson(madeBy('own-track', 'reference.json')).profile

  return {
    seconds: duration,
    sections,
    phrases,
    /** The original's lines in hundredths of a second: where each starts, where it ends, and where the voice lets go. */
    spans,
    tempo,
    /** Music left over when it has to be taken out, in dB. */
    leftover: fromJson(madeBy('two-files', 'reference.json')).profile.bleed,
    /** `voice` is the singer's own track, `left` what is left of the song without its music, `set` yours as meek sets it. */
    sounds: { original, music, voice, left: readWav(left), vocal, set },
    rig,
    start: { settings: OFF, ...rig.play(OFF) },
    steps,
    /** The last step as a real render, measured like any other file. */
    measured: checked.play(OFF),
    clip: (name, sound, [from, to]) => writeClip(join(site, 'sound', `${name}.mp3`), cut(sound, from, to), to - from),
  }
}
