import { expect, it, vi } from 'vitest'
import { drag, travel } from './drag'

const finger = (on: EventTarget, isPrimary = true) => ({ pointerId: 1, pointerType: 'touch', isPrimary, button: 0, clientX: 0, clientY: 0, currentTarget: on, preventDefault: vi.fn(), stopPropagation: vi.fn() })
const then = (on: EventTarget, type: string, clientX = 0) => on.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX, clientY: 0, shiftKey: false }))

it('turns with one thumb that means it, and says when the phone takes it away', () => {
  const [on, move, cancel] = [new EventTarget(), vi.fn(), vi.fn()]
  expect(drag(finger(on, false), { move, cancel })).toBe(false)

  drag(finger(on), { move, cancel })
  then(on, 'pointermove', 6)
  expect(move).not.toHaveBeenCalled()
  then(on, 'pointermove', 20)
  then(on, 'pointermove', 50)
  expect(move).toHaveBeenLastCalledWith(expect.objectContaining({ x: 30, stepX: 30 }))

  then(on, 'pointercancel')
  then(on, 'pointermove', 90)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(move).toHaveBeenCalledTimes(2)
})

it('goes by the way a thumb set off, and four times finer with shift', () => {
  const moved = { x: 0, y: 0, stepX: 30, stepY: -15, isAcross: false, isFine: false }
  expect(travel(moved, false)).toBeCloseTo(45 / 220)
  expect(travel({ ...moved, isFine: true }, false)).toBeCloseTo(45 / 880)
  expect(travel(moved, true)).toBeCloseTo(15 / 300)
  expect(travel({ ...moved, isAcross: true }, true)).toBeCloseTo(30 / 300)
  expect(travel(moved, true, true)).toBe(0)
})
