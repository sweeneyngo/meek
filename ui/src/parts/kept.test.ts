import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { kept, keptLook } from './kept'
import { useLook } from './wear'

afterEach(() => void vi.unstubAllGlobals())
/** Says what a picture on the page would be drawn with. */
const Picture = defineComponent(() => {
  const look = useLook()
  return () => `${look.value.colors.you} ${look.value.dither} ${look.value.dots}`
})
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

describe('a look that is only tried on', () => {
  it('is what the page wears, over the one that is kept', async () => {
    const has = store({ 'meek guides theme': 'phosphor', 'meek dots': '2' })
    vi.stubGlobal('document', { documentElement: { style: { setProperty: () => undefined } } })
    const worn = async (tried: ReturnType<typeof keptLook>['tried']['value']) => {
      const page = defineComponent(() => {
        const look = keptLook()
        look.tried.value = tried
        return () => [look.theme.value, ' ', look.dots.value, ' ', h(Picture)]
      })
      return (await renderToString(h(page))).replace(/<[^>]*>/g, '')
    }
    expect(await worn({})).toBe('phosphor 2 #ffc34a bayer 2')
    expect(await worn({ theme: 'ice', dots: '5' })).toBe('phosphor 2 #ffd93b bayer 5')
    expect(await worn({ dither: 'lines' })).toBe('phosphor 2 #ffc34a lines 2')
    expect([...has]).toEqual([['meek guides theme', 'phosphor'], ['meek dots', '2']])
  })
})
