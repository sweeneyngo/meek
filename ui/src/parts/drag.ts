/** A press that may turn into a drag. A `PointerEvent` is one. */
export type Press = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'isPrimary' | 'button' | 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'> & {
  currentTarget: EventTarget | null
}

/** `x` and `y` are how far it has come in pixels, and `stepX` and `stepY` how far since the last time. */
export type Moved = { x: number; y: number; stepX: number; stepY: number; isAcross: boolean; isFine: boolean }

export type Drag = {
  move: (moved: Moved) => void
  /** The phone took the finger away, for a call or to scroll, after something had moved. */
  cancel?: () => void
  /** It let go, or was taken away. */
  end?: () => void
}

/** A thumb wobbles before it means to move, a mouse much less. */
const STILL = { touch: 8, other: 3 }

type Pointed = Event & Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY' | 'shiftKey'>
const isPointed = (event: Event): event is Pointed => 'pointerId' in event
const isDrawn = (on: EventTarget): on is Element => 'setPointerCapture' in on

/**
 * For a finger that moves on something of ours. The browser takes a quick one for a throw, also where nothing scrolls,
 * and then the next press only stops that throw: whatever is pressed right after a drag doesn't get it.
 */
export function keepFromThrowing(e: Pick<TouchEvent, 'cancelable' | 'preventDefault'>) {
  if (e.cancelable) e.preventDefault()
}

/**
 * Follows the mouse or one finger from a press until it lets go. False for a press that drags nothing: another
 * button of the mouse, or a second finger.
 */
export function drag(press: Press, { move, cancel, end }: Drag): boolean {
  const on = press.currentTarget
  if (on === null || press.button !== 0 || !press.isPrimary) return false
  press.preventDefault()
  // What is around it must not take the same press, as a picture of time would to go there.
  press.stopPropagation()
  if (isDrawn(on)) on.setPointerCapture(press.pointerId)
  const isTouch = press.pointerType === 'touch'
  let from = { x: press.clientX, y: press.clientY }
  let last = from
  let isAcross: boolean | null = null

  function follow(event: Event) {
    if (!isPointed(event) || event.pointerId !== press.pointerId) return
    const at = { x: event.clientX, y: event.clientY }
    if (isAcross === null) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < STILL[isTouch ? 'touch' : 'other']) return
      isAcross = Math.abs(at.x - from.x) > Math.abs(at.y - from.y)
      // A thumb counts from where the wobble ended.
      if (isTouch) [from, last] = [at, at]
    }
    move({ x: at.x - from.x, y: at.y - from.y, stepX: at.x - last.x, stepY: at.y - last.y, isAcross, isFine: event.shiftKey })
    last = at
  }

  /** Where the page scrolls under a thumb, up and down is the page's. */
  const scrolls = isDrawn(on) && getComputedStyle(on).touchAction !== 'none'
  const listening = new AbortController()
  function stop(event: Event) {
    if (!isPointed(event) || event.pointerId !== press.pointerId) return
    listening.abort()
    if (event.type === 'pointercancel' && isAcross !== null) cancel?.()
    end?.()
  }

  for (const [name, heard] of [['pointermove', follow], ['pointerup', stop], ['pointercancel', stop]] as const) {
    on.addEventListener(name, heard, { signal: listening.signal })
  }
  on.addEventListener('touchmove', (e) => (scrolls ? isAcross : isAcross !== null) && keepFromThrowing(e), { signal: listening.signal, passive: false })
  return true
}

/**
 * How far a wheel turned, in notches: a trackpad sends many small ones, which count for less. A sideways swipe is
 * none, so that it turns nothing.
 */
export function notches({ deltaX, deltaY, deltaMode }: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): number {
  if (Math.abs(deltaX) >= Math.abs(deltaY)) return 0
  return Math.min(1, Math.max(-1, deltaY / (deltaMode === 0 ? 100 : 3)))
}

/**
 * How much of its range a move turns a knob. A mouse goes up or to the right, four times finer with shift. A thumb
 * moves in an arc, so only the way it set off in counts. With `sideways` the page scrolls under it, and only
 * sideways turns.
 */
export function travel({ stepX, stepY, isAcross, isFine }: Moved, isTouch: boolean, sideways = false): number {
  if (!isTouch) return (stepX - stepY) / (isFine ? 880 : 220)
  if (isAcross) return stepX / 300
  return sideways ? 0 : -stepY / 300
}
