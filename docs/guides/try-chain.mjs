// Tries one of the nine chains: mixes the demo's singer that way, lets meek match the same singer to it, and says how far
// apart the two are. trust.mjs runs it once for each chain, side by side.
//   node docs/guides/try-chain.mjs <which one> <folder for its two clips>
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHAINS } from './chains.mjs'
import { OFF, WORK, madeBy, meek, openRig, round } from './core.mjs'
import { pageModule } from './page-code.mjs'
import { add, amp, cut, distance, throughSettings, writeClip, writeWav } from './sound.mjs'
import { ROOT } from './words.mjs'

/** The last line of the verse and the first of the chorus: some chains change between the two. */
const HEARD = [20, 28]
const PARTS = '0:00 Intro, 0:08 Verse, 0:24 Chorus, 0:40 Break, 0:48 Chorus, 1:04 Outro'

const [, , which, clips] = process.argv
const { make } = CHAINS[which]
const home = `chain-${which}`
const file = (name) => join(WORK, home, `${name}.wav`)
mkdirSync(join(WORK, home), { recursive: true })

const track = (name) => new Float32Array(readFileSync(join(ROOT, 'target/demo-song', `${name}.f32`)).buffer)
const voice = track('theirs')
const both = track('music')
const music = [0, 1].map((side) => Float32Array.from(voice, (_, i) => both[2 * i + side]))
const energy = (sound) => sound.reduce((sum, side) => side.reduce((all, value) => all + value * value, sum), 0)
const louder = (sound, db) => sound.map((side) => side.map((value) => value * amp(db)))

const dry = [voice, voice]
const made = make(dry)
const original = louder(made, 10 * Math.log10(energy(dry) / energy(made)) + 2.5)
const yours = louder(dry, -2)

writeWav(file('full'), add(music, original))
writeWav(file('inst'), music)
writeWav(file('stem'), original)
writeWav(file('yours'), yours)
await meek(home, 'reference', 'demo', '--full', file('full'), '--inst', file('inst'), '--stem', file('stem'), '--sections', PARTS) // prettier-ignore
await meek(home, 'check', 'demo', '--vocal', file('yours'))
const rig = await openRig(madeBy(home, 'rig.bin'))
const settings = rig.recipe()
const set = throughSettings(yours, settings, rig.play(settings).gain, rig.room(settings))
writeWav(file('set'), set)
await meek(home, 'check', 'demo', '--vocal', file('set'))
const checked = await openRig(madeBy(home, 'rig.bin'))
const { report } = checked.play(OFF)

const { judge } = await pageModule('verdict')
const seconds = HEARD[1] - HEARD[0]
await Promise.all([
  writeClip(join(clips, `chain-${which}-original.mp3`), cut(original, ...HEARD), seconds),
  writeClip(join(clips, `chain-${which}-set.mp3`), cut(set, ...HEARD), seconds),
])
console.log(
  JSON.stringify({
    before: round(distance(original, yours), 2),
    after: round(distance(original, set), 2),
    settings,
    lamps: Object.fromEntries(['eq', 'comp', 'room', 'delay', 'level'].map((unit) => [unit, judge(report, unit).word])),
  }),
)
