// Gives meek the same song as better and worse files, then checks a perfect copy of the vocal against each. Whatever it
// says then is a mistake.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { energy, louder, thicken } from './backing.mjs'
import { OFF, WORK, fromJson, madeBy, meek, openRig, round } from './core.mjs'
import { RATE, add, amp, cut, picture, readWav, run, writeWav } from './sound.mjs'
import { ROOT } from './words.mjs'

const PLACE = join(WORK, 'files')
const at = (file) => join(PLACE, file)
/** Two lines of the verse, and the rests after them. */
export const HEARD = [16, 24]
const SIZE = { columns: 240, rows: 64 }

/**
 * The off-vocal starts a little later than the song, as real files do. From the same start, two encoders would make the
 * same mistakes in the rests, and those would cancel out.
 */
const LATER = Math.round(0.25 * RATE) + 131
const later = (sound) => sound.map((side) => side.slice(LATER))

const each = (sound, change) => sound.map((side) => side.map(change))
const peak = (sound) => sound.reduce((most, side) => side.reduce((m, value) => Math.max(m, Math.abs(value)), most), 0)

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

/** Which files meek gets, from the best to the worst. `loud` ones were mastered 4 dB hotter, and so was the voice in them. */
export const FILES = [
  { name: 'the singer’s own track', short: 'own track', full: 'loud.wav', off: 'loud-off.wav', loud: true, own: true }, // prettier-ignore
  { name: 'two lossless files', short: 'lossless', full: 'full.wav', off: 'off.wav' },
  { name: 'two lossless files, mastered loud', short: 'loud', full: 'loud.wav', off: 'loud-off.wav', loud: true }, // prettier-ignore
  { name: 'a 320k mp3 and a lossless off-vocal', short: 'one mp3', full: 'loud-320.mp3', off: 'loud-off.wav', loud: true }, // prettier-ignore
  { name: 'two 320k mp3s', short: 'two mp3s', full: 'loud-320.mp3', off: 'loud-off-320.mp3', loud: true },
  { name: 'a video’s sound and a lossless off-vocal', short: 'video', full: 'loud.m4a', off: 'loud-off.wav', loud: true }, // prettier-ignore
  { name: 'two 128k mp3s', short: '128k mp3s', full: 'loud-128.mp3', off: 'loud-off-128.mp3', loud: true },
]

/** The same song as every kind of file. The voice is about 4 dB under the music, as in crates/cli/tests/oracle.rs. */
async function writeFiles() {
  mkdirSync(PLACE, { recursive: true })
  const demo = (name) => readWav(join(ROOT, 'target/demo', `${name}.wav`))
  const music = demo('inst')
  const backing = thicken(music)
  // The demo's singer is 4 dB over its thin backing.
  const singer = louder(demo('voice'), 10 * Math.log10(energy(backing) / energy(music)) - 8)
  const room = -20 * Math.log10(peak(add(backing, singer)))
  const [off, voice] = [louder(backing, room), louder(singer, room)]
  const [loudOff, loudVoice] = [louder(off, 4), louder(voice, 4)]
  // You sing to the off-vocal, so the copy of the vocal starts with it.
  const sounds = {
    'full.wav': add(off, voice),
    'off.wav': later(off),
    'voice.wav': later(voice),
    'loud.wav': limit(add(loudOff, loudVoice), -1),
    'loud-off.wav': later(limit(loudOff, -1)),
    'loud-voice.wav': later(loudVoice),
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

/** One pair of files: what meek gets out of it, and what it then says about the perfect copy. */
async function tryFile({ full, off, loud, own }, i, clip) {
  const home = `file-${i}`
  const [voice, left] = [at(loud ? 'loud-voice.wav' : 'voice.wav'), at(`left-${i}.wav`)]
  const files = ['--full', at(full), '--inst', at(off), ...(own ? ['--stem', voice] : []), '--save-vocal', left]
  await meek(home, 'reference', 'demo', ...files)
  await meek(home, 'check', 'demo', '--vocal', voice)
  const { profile } = fromJson(madeBy(home, 'reference.json'))
  const { report } = (await openRig(madeBy(home, 'rig.bin'))).play(OFF)
  const [want, have] = [readWav(voice), readWav(left)]
  const n = Math.min(want[0].length, have[0].length)
  const short = (sound) => sound.map((side) => side.subarray(0, n))
  const off2 = short(have).map((side, c) => side.map((value, at) => value - want[c][at]))
  console.log('ERROR', full, (10 * Math.log10(energy(off2) / energy(short(want)))).toFixed(1))
  console.log('NUMBERS', full, profile.bleed.toFixed(1), JSON.stringify(profile.bleed_bands.map(Math.round)), JSON.stringify(report.space), profile.tail_early, profile.tail_floor, profile.tail_highs, profile.tail_lows)
  // As loud as the others, to hear and to look at.
  const got = louder(readWav(left), loud ? 0 : 4)
  await clip(`file-${i}`, got, HEARD)
  return {
    left: own ? null : round(profile.bleed, 1),
    lines: profile.spans.length,
    report,
    heard: cut(got, ...HEARD),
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
  const tried = await inTurns(FILES, 4, (file, i) => tryFile(file, i, clip))
  // All as bright as the first one, so that what is brighter in another really is louder.
  const { top } = picture(tried[0].heard, SIZE)
  return tried.map(({ heard, ...made }) => ({ ...made, picture: picture(heard, { ...SIZE, top }) }))
}
