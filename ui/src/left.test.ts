import { afterEach, expect, it, vi } from 'vitest'
import { keptDesk, keptLeft } from './left'

afterEach(() => void vi.unstubAllGlobals())

it('what you left turned is known once after a reload, and nothing is lost while another window has it open', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) })
  const open = () => {
    const page = new EventTarget()
    return { left: keptLeft({ addEventListener: page.addEventListener.bind(page) }), close: () => page.dispatchEvent(new Event('pagehide')) }
  }
  const [one, two] = [open(), open()]
  one.left.add('v1')
  two.left.add('v2')
  expect([...open().left], 'both are still open').toEqual([])
  one.close()
  two.close()
  expect([[...open().left], [...open().left]]).toEqual([['v1', 'v2'], []])
})

it('a reload leads back to the blocks you were at, and only in that window', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) })
  const load = (at: string | null) => {
    const page = new EventTarget()
    const wasAt = keptDesk(() => at, { addEventListener: page.addEventListener.bind(page) })
    return { wasAt, close: () => page.dispatchEvent(new Event('pagehide')) }
  }
  load('v2').close()
  const { wasAt } = load(null)
  expect([wasAt('v2'), wasAt('v2'), load(null).wasAt('v2')], 'once').toEqual([true, false, false])
})
