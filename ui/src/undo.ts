/** Something that can be changed, and put back to how it was. */
export type Changing<T> = { now: () => T; go: (to: T) => void; isSame: (a: T, b: T) => boolean }

/** How many steps it goes back. */
const MOST = 80

/**
 * The way back through every change, and on again. A step may take a while, as when meek turns the knobs, or change
 * nothing after all. So it is only known where each one began, and what looks the same as now is passed over.
 */
export function createUndo<T>({ now, go, isSame }: Changing<T>) {
  const begun: T[] = []
  /** What was undone: where that has led back to, and where it had been. */
  let undone: { to: T; from: T }[] = []
  /** Nothing was changed since the last undo. */
  function isBack(): boolean {
    const last = undone.at(-1)
    return last !== undefined && isSame(last.to, now())
  }

  /** Has to run before every change that can be undone. */
  function begin() {
    const last = begun.at(-1)
    if (last === undefined || !isSame(last, now())) begun.push(now())
    // It counts as the same, but meek may have moved a knob that does nothing yet.
    else begun[begun.length - 1] = now()
    if (begun.length > MOST) begun.shift()
  }

  /** Both of them answer whether there was a step to take. */
  function undo(): boolean {
    const from = now()
    const at = begun.findLastIndex((one) => !isSame(one, from))
    const to = begun[at]
    if (to === undefined) return false
    if (!isBack()) undone = []
    begun.length = at + 1
    undone.push({ to, from })
    go(to)
    return true
  }

  /** After an undo while meek was still turning knobs, this goes to where they were by then, not to where they were going. `match` has to see to that. */
  function redo(): boolean {
    const last = isBack() ? undone.pop() : undefined
    if (!last) return false
    begin()
    go(last.from)
    return true
  }

  /** Where the step that goes on now has begun. */
  return { begin, undo, redo, start: () => begun.at(-1) ?? now() }
}
