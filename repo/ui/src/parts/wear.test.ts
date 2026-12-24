import { describe, expect, it } from 'vitest'
import { type Component, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { cssOf, useLook } from './wear'
import LookPart from './Look.vue'

const Look: Component = LookPart
/** Says what a picture at this place would be drawn with. */
const Probe = defineComponent(() => {
  const look = useLook()
  return () => `${look.value.colors.you} ${look.value.dither} ${look.value.dots}`
})
const seen = async (props: object, inner?: object) => {
  const inside = inner ? () => h(Look, inner, { default: () => h(Probe) }) : () => h(Probe)
  return (await renderToString(h(Look, props, { default: inside }))).replace(/<[^>]*>/g, '')
}

describe('a look', () => {
  it('is meek’s first one until something is chosen', async () => {
    expect(await seen({})).toBe('#ff4a14 bayer 3')
    expect(await seen({ theme: 'beige' })).toBe('#ff4a14 bayer 3')
  })

  it('keeps what it doesn’t choose from the one around it', async () => {
    expect(await seen({ theme: 'phosphor', dots: 2 }, { dither: 'lines' })).toBe('#ffc34a lines 2')
    expect(await seen({ theme: 'phosphor', dots: 2 }, { theme: 'ice' })).toBe('#ffd93b bayer 2')
  })

  it('hands CSS only what was chosen', () => {
    expect(cssOf({})).toEqual({})
    expect(cssOf({ theme: 'paper' })).toMatchObject({ '--bg': '#e7e1d0', 'color-scheme': 'light' })
    expect(Object.keys(cssOf({ theme: 'paper' }))).not.toContain('--text-font')
    expect(cssOf({ faces: 'code' })).toMatchObject({ '--text-font': "'JetBrains Mono', 'DotGothic16', monospace" })
    expect(Object.keys(cssOf({ faces: 'code' }))).not.toContain('--bg')
  })
})
