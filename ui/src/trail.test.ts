import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createTrail } from './trail'

/** A browser with a history of its own, which goes back and on a moment later, as a real one does. */
function browser() {
  const heard = new Set<() => void>()
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash: '' }]
  let at = 0
  const now = () => entries[at] ?? { state: null, hash: '' }
  const add = (state: unknown, hash: string) => entries.splice(++at, Infinity, { state, hash })
  const tell = () => heard.forEach((one) => one())
  const go = (by: number) =>
    void setTimeout(() => {
      // Before the first page there is another site.
      if (at + by < 0) left()
      else if (entries[at + by]) {
        at += by
        tell()
      }
    })
  const left = vi.fn()
  return {
    left,
    /** A song in the address is a step that the browser adds by itself. */
    song(name: string) {
      add(null, name)
      tell()
    },
    go,
    window: {
      history: { get state() { return now().state }, pushState: (state: unknown) => add(state, now().hash), replaceState: (state: unknown) => void (now().state = state), back: () => go(-1), go },
      location: { get hash() { return now().hash } },
      addEventListener: (_: string, one: () => void) => void heard.add(one),
      removeEventListener: (_: string, one: () => void) => void heard.delete(one),
    },
  }
}

it('the way back closes a list, goes to the place before, and skips what is closed or gone', async () => {
  vi.useFakeTimers()
  const [spot, isListed, gone, isNarrow, page] = [ref('chain'), ref(false), ref<string[]>([]), ref(true), browser()]
  const trail = createTrail({
    isOn: isNarrow, spot, isOpen: isListed, isAgain: true,
    shut: () => void (isListed.value = false),
    goTo: (to) => void (spot.value = to),
    isThere: (one) => !gone.value.includes(one),
    isOver: (one) => ['song', 'songs'].includes(one),
    isOfSong: (one) => ['eq', 'comp', 'echo'].includes(one),
  }, page.window)
  const settled = async () => {
    await nextTick()
    await vi.runAllTimersAsync()
  }
  const go = async (...places: string[]) => {
    for (const to of places) {
      spot.value = to
      await settled()
    }
  }
  const back = async (by = -1) => {
    page.go(by)
    await settled()
    return `${spot.value}${isListed.value ? ' with its list' : ''}`
  }

  await go('comp', 'song')
  expect([await back(), await back(1), await back(), await back()], 'to the place before, and on again').toEqual(['comp', 'song', 'comp', 'chain'])

  await go('eq', 'song', 'comp')
  isListed.value = true
  await settled()
  expect([await back(), await back(), await back()], 'first the list, and never the song that was closed').toEqual(['comp', 'eq', 'chain'])

  await go('comp', 'song')
  trail.close()
  await nextTick()
  await go('eq')
  expect([await back(), await back()], 'a cross takes you back, also when the next press comes before the browser is there').toEqual(['comp', 'chain'])

  // A list that is closed by a press leaves nothing behind, and one that leads somewhere is no step.
  isListed.value = true
  await settled()
  isListed.value = false
  await settled()
  isListed.value = true
  await settled()
  isListed.value = false
  await go('echo', 'comp', 'echo', 'eq')
  gone.value = ['echo']
  expect([await back(), await back()], 'a block that is gone, also twice').toEqual(['comp', 'chain'])

  await go('comp', 'songs')
  page.song('#another')
  spot.value = 'chain'
  await settled()
  await go('eq')
  expect([await back(), await back(), await back()], 'through the places of the song before').toEqual(['chain', 'comp', 'chain'])
  expect(page.left, 'and not out of meek yet').not.toHaveBeenCalled()
  await back()
  expect(page.left, 'from the first place it leaves meek').toHaveBeenCalledOnce()

  await go('comp', 'song', 'eq', 'comp')
  isNarrow.value = false
  await settled()
  await back()
  expect(page.left, 'and at once when the phone was turned so wide that they are one page').toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})
