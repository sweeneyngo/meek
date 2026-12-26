/** The open block on the page: whatever is done in it is typed into the line, and a drag is one step. */
import { computed } from 'vue'
import { BLOCKS, forYou, leaves } from './blocks'
import type { Line } from './line'
import { type Clock, openBlock } from './open'
import type { Rack } from './rack'
import type { Undo } from './racks'

/** A trackpad turns a wheel in many small events. This long without one, and the next is a new turn. */
const PAUSE = 400

type Pointed = Pick<PointerEvent, 'isPrimary'>

/**
 * What a finger, the mouse or a key turns from going down to letting go is one step. `marks` is run as a hold begins,
 * and what it answers with puts everything back to how it was then.
 */
function createHold(marks: () => () => void) {
  let isDown = false
  /** Whether it is a finger or the mouse, which a phone can take away. */
  let isPointer = false
  let hasTurned = false
  let wheeled = -PAUSE
  let back: (() => void) | undefined
  /** While a finger or the mouse holds, a key such as Shift for a finer drag changes nothing about the hold. */
  const isHeld = () => isDown && isPointer
  function down(by: 'pointer' | 'other') {
    isDown = true
    isPointer = by === 'pointer'
    hasTurned = false
    back = marks()
  }
  return {
    /** Whether what is turned now goes on from what the same hold has turned before. */
    goesOn(): boolean {
      const isOn = isDown && hasTurned
      hasTurned = isDown
      return isOn
    },
    up: ({ isPrimary }: Pointed) => void (isPrimary && (isDown = false)),
    /** Let go of from outside. The key or finger that comes up after this may never be heard of. */
    end: () => void (isDown = false),
    /** The phone took the finger away, so none of it counts. */
    lost({ isPrimary }: Pointed) {
      if (!isPrimary) return
      if (isHeld() && hasTurned) back?.()
      isDown = false
    },
    /** What the open block is listened to for, ahead of its own parts. */
    heard: {
      onPointerdownCapture: ({ isPrimary }: Pointed) => void (isPrimary && down('pointer')),
      onKeydownCapture: ({ repeat }: Pick<KeyboardEvent, 'repeat'>) => void (repeat || isHeld() || down('other')),
      onKeyupCapture: () => void (isHeld() || (isDown = false)),
      onWheelCapture({ timeStamp }: Pick<WheelEvent, 'timeStamp'>) {
        if (timeStamp - wheeled > PAUSE && !isHeld()) down('other')
        wheeled = timeStamp
      },
    },
  }
}

/** The song's clock, and whether something lies over the block, so that no hand is on it. */
type Around = Clock & { isCovered: () => boolean }

export function openOnPage({ rack, undo }: { rack: Rack; undo: Undo }, line: Line, around: Around) {
  const hold = createHold(() => {
    const [said, record] = [line.said.value, line.record.value]
    return () => {
      rack.go(undo.start())
      // The line and the record said what the drag did, and none of that is so.
      line.said.value = said
      line.record.value = record
    }
  })
  const unit = () => rack.open.value
  const name = () => BLOCKS[unit()].name
  const block = openBlock(rack, unit, around, {
    turn: (_, typed) => void (typed !== null && !around.isCovered() && line.act(name(), typed, hold.goesOn())),
    type(typed, [from, to]) {
      const verb = `${name()} `
      line.open(verb + typed, [verb.length + from, verb.length + to])
    },
    actions: () => [
      { name: rack.matching.value?.only === unit() ? 'stop' : 'match', isMain: true, onPick: () => line.act('match', name()) },
      { name: rack.out.value.has(unit()) ? 'turn on' : 'turn off', onPick: () => line.act('bypass', name()) },
    ],
  })
  const yours = computed(() => forYou(rack, unit()))
  // There is room for one line, and what someone can do comes first.
  return { block, hold, forYou: yours, leaves: computed(() => (yours.value === undefined ? leaves(rack, unit()) : undefined)) }
}
