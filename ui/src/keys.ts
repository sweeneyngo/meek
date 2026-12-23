/** Whether the control that has the focus needs a key for itself: a knob its arrows, a button the space bar. */
export function taken({ key, target, metaKey, ctrlKey, altKey }: Pick<KeyboardEvent, 'key' | 'target' | 'metaKey' | 'ctrlKey' | 'altKey'>): boolean {
  if (metaKey || ctrlKey || altKey) return true
  if (!(target instanceof Element)) return false
  if (target.closest('input[type=range]')) return key.startsWith('Arrow')
  if (target.closest('button')) return key === ' '
  return target.closest('input, select') !== null
}

/** A button clicked with the mouse gives the keys back: the next press of the space bar is for the song. */
export function letGo({ detail, target }: Pick<MouseEvent, 'detail' | 'target'>) {
  if (detail > 0 && target instanceof Element) target.closest('button')?.blur()
}
