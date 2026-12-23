// Gives meek the same song as better and worse files, then checks a perfect copy of the vocal against each. Whatever it
// says then is a mistake.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OFF, WORK, fromJson, madeBy, meek, openRig, round } from './core.mjs'
import { pageModule } from './page-code.mjs'
import { RATE, add, amp, cut, picture, readWav, run, writeWav } from './sound.mjs'
import { ROOT } from './words.mjs'

const PLACE = join(WORK, 'files')
const at = (file) => join(PLACE, file)
/** The last lines of the verse and the first of the chorus, with their rests. */
const HEARD = [16, 24]

const each = (sound, change) => sound.map((side) => side.map(change))
const louder = (sound, db) => each(sound, (value) => value * amp(db))
const energy = (sound) => sound.reduce((sum, side) => side.reduce((all, value) => all + value * value, sum), 0)
const peak = (sound) => sound.reduce((most, side) => side.reduce((m, value) => Math.max(m, Math.abs(value)), most), 0)

/** Something between all the notes, as strings, cymbals and rooms leave there: noise that is darker the higher it gets. */
function thicken(music) {
  let seed = 7
  function roll() {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1
  }
  const bed = music.map((side) => {
    let [low, middle] = [0, 0]
    return side.map(() => {
      const now = roll()
      low += 0.03 * (now - low)
      middle += 0.2 * (now - middle)
      return 3 * low + 0.35 * middle + 0.04 * now
    })
  })
  return add(music, louder(bed, 10 * Math.log10(energy(music) / energy(bed))))
}

/** What makes a master loud: nothing gets over the ceiling, and it lets go within 50 ms. */
function limit(sound, ceiling) {
  const step = RATE / 1000
  const steps = Math.floor(sound[0].length / step) + 1
  const peaks = Float32Array.from({ length: steps }, (_, j) =>
    peak(sound.map((side) => side.subarray(j * step, (j + 1) * step))),
  )
  let now = 1
  const gains = peaks.map((_, j) => {
    const next = Math.min(1, amp(ceiling) / Math.max(1e-9, ...peaks.subarray(j, j + 5)))
    now = next < now ? next : now + (next - now) * (1 - Math.exp(-1 / 50))
    return now
  })
  return each(sound, (value, i) => value * gains[Math.floor(i / step)])
}

const encode = (from, to, ...how) =>
  run('ffmpeg', ['-v', 'error', '-y', '-i', at(from), '-ar', '44100', ...how, at(to)])
const mp3 = (from, to, rate) => encode(from, to, '-c:a', 'libmp3lame', '-b:a', rate)

/** Which files meek gets. `loud` ones were mastered 4 dB hotter, and so was the voice in them. */
export const FILES = [
  { name: 'the singer’s own track', short: 'own track', full: 'loud.wav', off: 'loud-off.wav', loud: true, own: true },
  { name: 'lossless', short: 'lossless', full: 'full.wav', off: 'off.wav' },
  { name: 'lossless, a loud master', short: 'loud', full: 'loud.wav', off: 'loud-off.wav', loud: true },
  { name: 'two 320k mp3s', short: '320k', full: 'loud-320.mp3', off: 'loud-off-320.mp3', loud: true },
  {
    name: 'a 320k mp3 and a lossless off-vocal',
    short: 'mixed',
    full: 'loud-320.mp3',
    off: 'loud-off.wav',
    loud: true,
  },
  { name: 'two 128k mp3s', short: '128k', full: 'loud-128.mp3', off: 'loud-off-128.mp3', loud: true },
  {
    name: 'a video’s sound and a lossless off-vocal',
    short: 'video',
    full: 'loud.m4a',
    off: 'loud-off.wav',
    loud: true,
  },
]

/** The same song as every kind of file. The voice is 4 dB under the music, as in the song meek was tried on by hand. */
async function writeFiles() {
  mkdirSync(PLACE, { recursive: true })
  const demo = (name) => readWav(join(ROOT, 'target/demo', `${name}.wav`))
  const [backing, singer] = [thicken(demo('inst')), louder(demo('voice'), -8)]
  const room = -20 * Math.log10(peak(add(backing, singer)))
  const [off, voice] = [louder(backing, room), louder(singer, room)]
  const [loudOff, loudVoice] = [louder(off, 4), louder(voice, 4)]
  const sounds = {
    'off.wav': off,
    'full.wav': add(off, voice),
    'voice.wav': voice,
    'loud-off.wav': limit(loudOff, -1),
    'loud.wav': limit(add(loudOff, loudVoice), -1),
    'loud-voice.wav': loudVoice,
  }
  for (const [file, sound] of Object.entries(sounds)) writeWav(at(file), sound)
  await Promise.all([
    mp3('loud.wav', 'loud-320.mp3', '320k'),
    mp3('loud-off.wav', 'loud-off-320.mp3', '320k'),
    mp3('loud.wav', 'loud-128.mp3', '128k'),
    mp3('loud-off.wav', 'loud-off-128.mp3', '128k'),
    encode('loud.wav', 'loud.m4a', '-c:a', 'aac', '-b:a', '128k'),
  ])
}

/** One pair of files: how much music is left, how far off each reading is, and what meek says to the perfect copy. */
async function tryFile({ full, off, loud, own }, i, clip) {
  const home = `file-${i}`
  const [voice, left] = [at(loud ? 'loud-voice.wav' : 'voice.wav'), at(`left-${i}.wav`)]
  const files = ['--full', at(full), '--inst', at(off), ...(own ? ['--stem', voice] : []), '--save-vocal', left]
  await meek(home, 'reference', 'demo', ...files)
  await meek(home, 'check', 'demo', '--vocal', voice)
  const { profile } = fromJson(madeBy(home, 'reference.json'))
  const { report } = (await openRig(madeBy(home, 'rig.bin'))).play(OFF)
  const { judge } = await pageModule('verdict')
  const rows = [...report.dynamics, ...report.space].map(({ key, status, orig, yours }) => {
    const known = status !== 'unknown' && orig !== null && yours !== null
    return [key, known ? round(key === 'level' ? -report.level : orig - yours, 2) : null]
  })
  const heard = cut(readWav(left), ...HEARD)
  await clip(`file-${i}`, readWav(left), HEARD)
  return {
    left: own ? null : round(profile.bleed, 1),
    lines: profile.spans.length,
    off: {
      ...Object.fromEntries(rows),
      tone: report.tone.fit && round(report.tone.fit.before, 2),
      bands: report.tone.fit?.by_band.length ?? 0,
      delay: report.delay,
    },
    lamps: ['eq', 'comp', 'room', 'delay', 'level'].map((unit) => judge(report, unit).word),
    picture: picture(heard, { columns: 240, rows: 64, top: null }),
  }
}

/** Some at a time, in order. */
export async function inTurns(list, atOnce, run) {
  const out = []
  let next = 0
  const line = async () => {
    while (next < list.length) {
      const i = next++
      out[i] = await run(list[i], i)
    }
  }
  await Promise.all(Array.from({ length: atOnce }, line))
  return out
}

export async function tryFiles(clip) {
  await writeFiles()
  return inTurns(FILES, 4, (file, i) => tryFile(file, i, clip))
}
