// Asks meek for the guides: the program itself, and core's version for the browser.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRig } from '../../ui/src/rig.ts'
import { run } from './sound.mjs'
import { ROOT } from './words.mjs'

/** Everything the guides make on their way. */
export const WORK = join(ROOT, 'target/guides')
export const NAME = 'demo'
/** Settings that change nothing. */
export const OFF = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }

export const round = (x, digits) => Number(x.toFixed(digits))
export const fromJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

/** Runs the program with a folder of its own, never with your songs. */
export const meek = (home, ...args) =>
  run(join(ROOT, 'target/release/meek'), args, { env: { ...process.env, MEEK_HOME: join(WORK, home) } })
export const madeBy = (home, file) => join(WORK, home, 'songs', NAME, file)

/** Core in the browser's version, with one vocal open in it. */
export async function openRig(path) {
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
