// A thicker backing for the demo's singer. The demo's own has a few clean notes, and most real ones are full of sound
// between the notes. That is what decides how well meek can take the music out.
import { RATE, add, amp } from './sound.mjs'

/** The chords of the demo song, one a bar, as in scripts/demo-song.mjs. */
const CHORDS = [[48, 55, 64, 67, 71], [50, 57, 62, 66, 69], [47, 54, 62, 66, 69], [52, 55, 59, 62, 67]] // prettier-ignore
const BAR = 2 * RATE
const PLAYERS = 5

/** The same numbers between -1 and 1 every time. */
function dice(seed) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1
  }
}

const CYCLE = 2048
/** One round of a string, bright enough to reach over the voice. */
function cycle(hz, roll) {
  const table = new Float32Array(CYCLE + 1)
  for (let h = 1; h <= Math.min(40, 15000 / hz); h++) {
    const [start, loud] = [Math.PI * roll(), h ** -1.1]
    for (let i = 0; i <= CYCLE; i++) table[i] += loud * Math.sin((2 * Math.PI * h * i) / CYCLE + start)
  }
  return table
}

/** A string section on the song's chords. No two players are in tune, so there is sound between all the notes. */
function strings(length) {
  const roll = dice(3)
  const [left, right] = [new Float32Array(length), new Float32Array(length)]
  function play(from, note) {
    const hz = 440 * 2 ** ((note + 0.18 * roll() - 69) / 12)
    const table = cycle(hz, roll)
    const place = (Math.PI / 2) * (0.5 + 0.45 * roll())
    const [toLeft, toRight] = [Math.cos(place), Math.sin(place)]
    const [speed, start] = [4.5 + roll(), 3 * roll()]
    const count = Math.min(length - from, Math.round(1.07 * BAR))
    const edge = 0.12 * RATE
    let [at, step] = [CYCLE * Math.abs(roll()), 0]
    for (let i = 0; i < count; i++) {
      // The hand shakes slowly enough to look at it now and then.
      if (i % 64 === 0) {
        step = ((hz * CYCLE) / RATE) * (1 + 0.004 * Math.sin((2 * Math.PI * speed * i) / RATE + start))
      }
      at = (at + step) % CYCLE
      const near = Math.floor(at)
      const value =
        (table[near] + (table[near + 1] - table[near]) * (at - near)) * Math.min(1, i / edge, (count - i) / edge)
      left[from + i] += toLeft * value
      right[from + i] += toRight * value
    }
  }
  for (let from = 0; from < length; from += BAR) {
    for (const note of CHORDS[(from / BAR) % CHORDS.length]) for (let p = 0; p < PLAYERS; p++) play(from, note)
  }
  return [left, right]
}

/** Air: noise that is darker the higher it gets. */
function air(length) {
  const roll = dice(7)
  return [0, 1].map(() => {
    let [low, middle] = [0, 0]
    return Float32Array.from({ length }, () => {
      const now = roll()
      low += 0.03 * (now - low)
      middle += 0.2 * (now - middle)
      return 3 * low + 0.35 * middle + 0.04 * now
    })
  })
}

export const energy = (sound) => sound.reduce((sum, side) => side.reduce((all, value) => all + value * value, sum), 0)
export const louder = (sound, db) => sound.map((side) => side.map((value) => value * amp(db)))

/**
 * The music with strings and air. Two lossless files then leave -34 dB of it in the voice, and with an mp3 it is -29.
 * With the real song in trust.md it was -40 and -31. Without this it would be -20 in both.
 */
export function thicken(music) {
  const beside = (sound, db) => louder(sound, 10 * Math.log10(energy(music) / energy(sound)) + db)
  const { length } = music[0]
  return add(add(music, beside(strings(length), 3)), beside(air(length), -12))
}
