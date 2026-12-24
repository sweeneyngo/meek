import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { left, letGo, pointed, taken } from './keys'

/** A control on the page, as far as the keys care. */
class Control {
  focused = true
  constructor(readonly selectors: string[]) {}
  closest(list: string) {
    return list.split(', ').some((s) => this.selectors.includes(s)) ? this : null
  }
  blur() {
    this.focused = false
  }
}

beforeEach(() => void vi.stubGlobal('Element', Control))
afterEach(() => vi.unstubAllGlobals())

const [knob, button, name, page] = [['input', 'input[type=range]'], ['button'], ['input'], []].map((s) => new Control(s))
// @ts-expect-error A fake control.
const press = (key: string, target: Control | undefined, held = false) => taken({ key, target, metaKey: held, ctrlKey: false, altKey: false })
// @ts-expect-error A fake control.
const click = (detail: number, target: Control) => letGo({ detail, target })

describe('keys', () => {
  it('play the song after you have used a knob, which only needs its arrows', () => {
    expect([' ', '1', '2', 'v'].map((key) => press(key, knob))).toEqual([false, false, false, false])
    expect(press('ArrowLeft', knob)).toBe(true)
  })

  it('stay with whoever is typing, choosing or using a shortcut', () => {
    expect(['1', ' ', 'v'].map((key) => press(key, name))).toEqual([true, true, true])
    expect(press('1', page, true)).toBe(true)
  })

  it('are for a list you got to by keyboard, and for the song again after you clicked one', () => {
    const [list, other] = [new Control(['select']), new Control(['select'])]
    const both = () => [press('a', list), press(' ', list)]
    expect(both()).toEqual([true, true])
    // @ts-expect-error A fake control.
    const [mouse, leave] = [(target: Control) => pointed({ target }), (target: Control) => left({ target })]
    mouse(list)
    expect(both(), 'after a click').toEqual([false, false])
    leave(other)
    expect(both(), 'something else lost the focus').toEqual([false, false])
    vi.stubGlobal('document', { activeElement: list })
    leave(list)
    expect(both(), 'back from another tab').toEqual([false, false])
    vi.stubGlobal('document', { activeElement: null })
    leave(list)
    expect(both(), 'and back by keyboard').toEqual([true, true])
    mouse(list)
    mouse(other)
    expect([press('a', list), press('a', other)]).toEqual([true, false])
  })

  it('leave the space bar to a button you got to by keyboard, and take it back from one you clicked', () => {
    expect([press(' ', button), press('1', button)]).toEqual([true, false])
    const [clicked, pressed] = [new Control(['button']), new Control(['button'])]
    click(1, clicked)
    click(0, pressed)
    expect([clicked.focused, pressed.focused]).toEqual([false, true])
  })
})
