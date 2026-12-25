/** The open block on the new page: whatever is done in it is typed into the line, and a drag is one step. */
import { BLOCKS } from './blocks'
import type { Line } from './line'
import { type Clock, openBlock } from './open'
import type { Rack } from './rack'
import type { Undo } from './racks'

/** A trackpad turns a wheel in many small events. This long without one, and the next is a new turn. */
const PAUSE = 400

type Pointed = Pick<PointerEvent, 'isPrimary'>

/**
 * What a finger, the mouse or a key turns from going down to letting go is one step. `back` puts everything where
 * that step began.
 */
function createHold(back: () => void) {
  let isDown = false
  /** Whether it is a finger or the mouse, which a phone can take away. */
  let isPointer = false
  let hasTurned = false
  let wheeled = -PAUSE
  function down(by: 'pointer' | 'other') {
    isDown = true
    isPointer = by === 'pointer'
    hasTurned = false
  }
  return {
    /** Whether what is turned now goes on from what the same hold has turned before. */
    goesOn(): boolean {
      const isOn = isDown && hasTurned
      hasTurned = isDown
      return isOn
    },
    up: ({ isPrimary }: Pointed) => void (isPrimary && (isDown = false)),
    /** The phone took the finger away, so none of it counts. */
    lost({ isPrimary }: Pointed) {
      if (!isPrimary) return
      if (isDown && isPointer && hasTurned) back()
      isDown = false
    },
    /** What the open block is listened to for, ahead of its own parts. */
    heard: {
      onPointerdownCapture: ({ isPrimary }: Pointed) => void (isPrimary && down('pointer')),
      onKeydownCapture: ({ repeat }: Pick<KeyboardEvent, 'repeat'>) => void (repeat || down('other')),
      onKeyupCapture: () => void (isDown = false),
      onWheelCapture({ timeStamp }: Pick<WheelEvent, 'timeStamp'>) {
        if (timeStamp - wheeled > PAUSE) down('other')
        wheeled = timeStamp
      },
    },
  }
}

export function openOnPage({ rack, undo }: { rack: Rack; undo: Undo }, line: Line, clock: Clock) {
  const hold = createHold(() => rack.go(undo.start()))
  const unit = () => rack.open.value
  const name = () => BLOCKS[unit()].name
  const block = openBlock(rack, unit, clock, {
    turn: (_, typed) => void (typed !== null && line.act(name(), typed, hold.goesOn())),
    type(typed, [from, to]) {
      const verb = `${name()} `
      line.open(verb + typed, [verb.length + from, verb.length + to])
    },
    actions: () => [
      { name: rack.matching.value?.only === unit() ? 'stop' : 'match', isMain: true, onPick: () => line.act('match', name()) },
      { name: rack.out.value.has(unit()) ? 'turn on' : 'turn off', onPick: () => line.act('bypass', name()) },
    ],
  })
  return { block, hold }
}
