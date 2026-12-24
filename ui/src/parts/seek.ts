/** For a picture of time: pressing it, or dragging across it, goes to where the pointer is, from 0 to 1. */
export function seeking(go: (at: number) => void) {
  function follow(e: PointerEvent) {
    if (!(e.currentTarget instanceof HTMLElement)) return
    const { left, width } = e.currentTarget.getBoundingClientRect()
    go(Math.min(1, Math.max(0, (e.clientX - left) / Math.max(1, width))))
  }
  return {
    pointerdown(e: PointerEvent) {
      if (e.button !== 0 || !(e.currentTarget instanceof HTMLElement)) return
      e.currentTarget.setPointerCapture(e.pointerId)
      follow(e)
    },
    pointermove(e: PointerEvent) {
      if (e.currentTarget instanceof HTMLElement && e.currentTarget.hasPointerCapture(e.pointerId)) follow(e)
    },
  }
}
