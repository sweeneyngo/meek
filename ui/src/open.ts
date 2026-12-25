import { type ComputedRef, computed } from 'vue'
import { BLOCKS, TITLES } from './blocks'
import { bandsBlock } from './open-eq'
import { type Body, type Clock, type Hold, type OpenRack, handsOn } from './open-hands'
import { compBlock, delayBlock, levelBlock, reverbBlock } from './open-time'
import type { BlockAction } from './parts/BlockInfo.vue'
import type { EditorProps } from './parts/Editor.vue'
import type { Unit } from './types'

export type { Clock, OpenRack } from './open-hands'

/** What becomes of what is done in an open block, and what can be done with the block as a whole. `forYou` is what only you can put right, where there is something. */
export type Doing = Hold & { actions: () => BlockAction[]; forYou?: () => string | undefined }

/** The rack as one block's editor shows it, and turns it. */
export function openBlock(rack: OpenRack, unit: () => Unit, clock: Clock, doing: Doing): ComputedRef<EditorProps> {
  const hands = handsOn(rack, unit, clock, doing)
  const blocks: Record<Unit, () => Body> = {
    eq: bandsBlock(hands),
    comp: compBlock(hands),
    room: reverbBlock(hands),
    delay: delayBlock(hands),
    level: levelBlock(hands),
  }
  return computed(() => {
    const one = unit()
    return { info: { ...BLOCKS[one], title: TITLES[one], about: doing.forYou?.() ?? JOBS[one], actions: doing.actions() }, ...blocks[one]() }
  })
}

const JOBS: Record<Unit, string> = {
  eq: 'shapes the tone',
  comp: 'evens out words',
  room: 'space around the voice',
  delay: 'repeats in time',
  level: 'level of the voice',
}
