import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { kept } from './kept'

afterEach(() => void vi.unstubAllGlobals())
const known = (name: string) => ['signal', 'amber'].includes(name)

function store(first: Record<string, string> = {}) {
  const has = new Map(Object.entries(first))
  vi.stubGlobal('localStorage', { getItem: (key: string) => has.get(key) ?? null, setItem: (key: string, value: string) => has.set(key, value) })
  return has
}

describe('a choice', () => {
  it('is still there after a reload', async () => {
    const has = store()
    const theme = kept('theme', 'signal', known)
    expect(theme.value).toBe('signal')
    theme.value = 'amber'
    await nextTick()
    expect(has.get('theme')).toBe('amber')
    expect(kept('theme', 'signal', known).value).toBe('amber')
  })

  it('is dropped when it no longer exists', () => {
    store({ theme: 'beige' })
    expect(kept('theme', 'signal', known).value).toBe('signal')
  })

  it('works for as long as the page is open where the browser keeps nothing', async () => {
    const refuse = () => {
      throw new Error('denied')
    }
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse })
    const theme = kept('theme', 'signal', known)
    theme.value = 'amber'
    await nextTick()
    expect(theme.value).toBe('amber')
  })
})
