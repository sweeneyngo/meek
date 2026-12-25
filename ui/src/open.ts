import { type ComputedRef, computed } from 'vue'
import { bandsBlock } from './open-eq'
import { type Body, type Clock, type OpenRack, handsOn } from './open-hands'
import { compBlock, delayBlock, levelBlock, reverbBlock } from './open-time'
import type { EditorProps } from './parts/Editor.vue'
import type { Unit } from './types'

export type { Clock, OpenRack } from './open-hands'

/** The rack as one block's editor shows it, and turns it. */
export function openBlock(rack: OpenRack, unit: () => Unit, clock: Clock): ComputedRef<EditorProps> {
  const hands = handsOn(rack, unit, clock)
  const blocks: Record<Unit, () => Body> = {
    eq: bandsBlock(hands),
    comp: compBlock(hands),
    room: reverbBlock(hands),
    delay: delayBlock(hands),
    level: levelBlock(hands),
  }
  return computed(() => {
    const one = unit()
    const [name, jp, title, about] = ABOUT[one]
    const actions = [
      { name: 'match', isMain: true, onPick: () => void rack.fix(one) },
      { name: rack.out.value.has(one) ? 'turn on' : 'turn off', onPick: () => rack.flip(one) },
    ]
    return { info: { name, jp, title, about, actions }, ...blocks[one]() }
  })
}

/** Each block's name as it is typed, its name in two languages, and its job. */
const ABOUT: Record<Unit, [string, string, string, string]> = {
  eq: ['eq', '音色', 'EQ', 'shapes the tone'],
  comp: ['comp', '圧縮', 'Compressor', 'evens out words'],
  room: ['reverb', '残響', 'Reverb', 'space around the voice'],
  delay: ['delay', '遅延', 'Delay', 'repeats in time'],
  level: ['level', '音量', 'Level', 'level of the voice'],
}
