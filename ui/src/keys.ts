/** A list that was opened with the mouse keeps the focus afterwards, but the keys aren't meant for it. */
let clicked: Element | null = null

/** Remembers which list the mouse went to, until it goes elsewhere or the list loses the focus. */
export function pointed({ target }: Pick<Event, 'target'>) {
  clicked = target instanceof Element ? target.closest('select') : null
}
/** Another tab or window takes the focus only for a while: then the list is still the active element. */
export function left({ target }: Pick<Event, 'target'>) {
  if (target === clicked && document.activeElement !== target) clicked = null
}

/** Notes where the focus is, for whoever takes it for a while. What this answers with gives it back. */
export function lendFocus(): () => void {
  const [owner, mouse] = [document.activeElement, clicked]
  return () => {
    if (owner instanceof HTMLElement) owner.focus({ preventScroll: true })
    clicked = mouse
  }
}

/** Whether the control that has the focus needs a key for itself: a knob its arrows, a button the space bar. */
export function taken({ key, target, metaKey, ctrlKey, altKey }: Pick<KeyboardEvent, 'key' | 'target' | 'metaKey' | 'ctrlKey' | 'altKey'>): boolean {
  if (metaKey || ctrlKey || altKey) return true
  if (!(target instanceof Element)) return false
  if (target.closest('input[type=range]')) return key.startsWith('Arrow')
  if (target.closest('button')) return key === ' '
  const field = target.closest('input, select')
  return field !== null && field !== clicked
}

/** A button clicked with the mouse gives the keys back: the next press of the space bar is for the song. */
export function letGo({ detail, target }: Pick<MouseEvent, 'detail' | 'target'>) {
  if (detail > 0 && target instanceof Element) target.closest('button')?.blur()
}
