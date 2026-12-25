import { BLOCKS, MAIN } from '../blocks'
import { type Desk, SILENT } from '../desk'
import { clamp } from '../knobs'
import { freqAt, response } from '../pictures'
import type { Rack } from '../rack'
import type { Unit } from '../types'
import type { Paint, Screen } from './screen'
import type { Color } from './themes'

/** What a picture of a block shows. `cut` is how far the compressor turns the voice down, in dB, over the song. */
type Doing = { desk: Desk; cut: ArrayLike<number>; isOn: boolean }
type Stamp = (screen: Screen, doing: Doing, color: Color) => void

/** The pictures of a reverb and an echo are this many seconds wide, and reach this far down in dB. */
const WIDE = 2
const DEEP = 46

const columns = ({ w }: Screen, at: (u: number) => number) => Array.from({ length: w }, (_, x) => at((x + 0.5) / w))

const eq: Stamp = (screen, { desk }, color) => {
  const { w, h } = screen
  const middle = (h - 1) / 2
  const curve = columns(screen, (u) => clamp(middle - (response(desk.eq, freqAt(u * w, w)) / 12) * middle, 0, h - 1))
  screen.row(middle, 'line', 2)
  curve.forEach((y, x) => screen.box({ x, y: Math.min(y, middle), w: 1, h: Math.abs(y - middle) }, color, 0.35))
  screen.line(curve, color)
}

/** Hangs from the top, as far down as each moment is turned down. */
const comp: Stamp = (screen, { cut }, color) => {
  const { w, h } = screen
  const teeth = Math.ceil(w / 2)
  const size = cut.length / teeth
  for (let i = 0; i < teeth; i++) {
    let deepest = 0
    for (let j = Math.floor(i * size); j < (i + 1) * size; j++) deepest = Math.min(deepest, cut[j] ?? 0)
    screen.box({ x: 2 * i, y: 0, w: 1, h: clamp((-deepest / 14) * h, 1, h) }, color)
  }
}

const room: Stamp = (screen, { desk: { room: { send, decay } } }, color) => {
  const { w, h } = screen
  screen.row(h - 1, 'line', 2)
  if (send <= SILENT) return
  for (let x = 0; x < w; x++) {
    const u = x / w
    const y = clamp((6 - send + (60 * u * WIDE) / decay) / DEEP, 0, 1) * h
    screen.box({ x, y, w: 1, h: h - y }, color, 0.8 - 0.75 * u)
  }
}

/** The word itself, then every time it comes back. */
const delay: Stamp = (screen, { desk: { delay: { ms, level, feedback } } }, color) => {
  const { w, h } = screen
  screen.row(h - 1, 'line', 2)
  screen.box({ x: 0, y: 0, w: 3, h }, color)
  const times = level > SILENT ? Math.floor((WIDE * 1000) / ms) : 0
  for (let n = 1; n <= times; n++) {
    const y = clamp(-(level + feedback * (n - 1)) / DEEP, 0, 1) * h
    screen.box({ x: ((n * ms) / 1000 / WIDE) * w, y, w: 3, h: h - y }, color, 0.6)
  }
}

const level: Stamp = (screen, { desk }, color) => {
  const { w, h } = screen
  const x = clamp((desk.level + 24) / 48, 0, 1) * (w - 2)
  screen.column(w / 2, 'line', 2)
  screen.box({ x: 0, y: h * 0.3, w: x, h: h * 0.4 }, color, 0.6)
  screen.box({ x, y: 0, w: 2, h }, color)
}

const STAMPS: Record<Unit, Stamp> = { eq, comp, room, delay, level }

/** What a block does with its settings as they are, at the size of a stamp. One that is off steps back. */
const stampOf = (unit: Unit, doing: Doing): Paint => (screen) => STAMPS[unit](screen, doing, doing.isOn ? 'ink' : 'line')

/** A block of the chain, as it stands on the screen. */
export type Block = {
  name: string
  jp: string
  /** Its main setting. */
  value: string
  /** How it compares with the original, or `off`. */
  word: string
  isOn: boolean
  paint: Paint
}

export const blockOf = (unit: Unit, { word, ...now }: Doing & { word: string }): Block => ({
  ...BLOCKS[unit],
  value: MAIN[unit](now.desk),
  word: now.isOn ? word.toLowerCase() : 'off',
  isOn: now.isOn,
  paint: stampOf(unit, now),
})

/** The blocks that run beside the voice. They come after `>`. */
export const SENDS = ['verb', 'echo']

/** The chain as it is now, in the order the sound takes. */
export const chainOf = ({ units, desk, out, words, played }: Rack): Block[] =>
  units.map((unit) => blockOf(unit, { desk: desk.value, cut: played.value.cut, word: words.value[unit].word, isOn: !out.value.has(unit) }))

/** The color of each word a block can say about itself. Any other one says what is off, and has yours. */
const TONES: Record<string, string> = { match: 'ink', off: 'ink', close: 'dim', 'by ear': 'dim' }
export const toneOf = (word: string) => TONES[word] ?? 'you'
