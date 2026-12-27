import { BLOCKS, MAIN } from '../blocks'
import { type Desk, setOf } from '../desk'
import { ALL } from '../kinds/all'
import type { Rack } from '../rack'
import type { Unit } from '../types'
import type { Paint } from './screen'

/** What a picture of a block shows. `cut` is how far the compressor turns the voice down, in dB, over the song. */
type Doing = { desk: Desk; cut: ArrayLike<number>; isOn: boolean }

/** What a block does with its settings as they are, at the size of a stamp. One that is off steps back. */
const stampOf = <U extends Unit>(unit: U, { desk, cut, isOn }: Doing): Paint => (screen) => ALL[unit].stamp(screen, { set: setOf(desk, unit), cut }, isOn ? 'ink' : 'line')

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
export const SENDS = Object.values(ALL).filter(({ isSend }) => isSend).map(({ name }) => name)

/** The chain as it is now, in the order the sound takes. */
export const chainOf = ({ units, desk, out, words, played }: Rack): Block[] =>
  units.map((unit) => blockOf(unit, { desk: desk.value, cut: played.value.cut, word: words.value[unit].word, isOn: !out.value.has(unit) }))

/** The color of each word a block can say about itself. Any other one says what is off, and has yours. */
const TONES: Record<string, string> = { match: 'ink', set: 'ink', off: 'ink', close: 'dim', 'by ear': 'dim' }
export const toneOf = (word: string) => TONES[word] ?? 'you'
