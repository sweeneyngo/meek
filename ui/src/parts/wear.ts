import { type ComputedRef, type InjectionKey, computed, inject, provide } from 'vue'
import type { Dither } from './screen'
import { type Colors, THEMES, cssOfColors, isDark, themeOf } from './themes'
import { PAIRS, cssOfPair, pairOf } from './typefaces'

/** What someone can choose about the look. Names that don't exist count as not chosen. */
export type Wish = { theme?: string | undefined; faces?: string | undefined; dither?: Dither | undefined; dots?: number | undefined }
export type Worn = { colors: Colors; dither: Dither; dots: number }

const WORN: InjectionKey<ComputedRef<Worn>> = Symbol('look')
const PLAIN = computed<Worn>(() => ({ colors: THEMES[0].colors, dither: 'bayer', dots: 3 }))

/** The look around a part, for what CSS can't color: pictures. */
export const useLook = () => inject(WORN, PLAIN)

/** Puts a look on everything inside. What isn't chosen stays as it is around it. */
export function wear(wish: () => Wish) {
  const around = useLook()
  const worn = computed<Worn>(() => {
    const { theme = '', dither, dots } = wish()
    return { colors: themeOf(theme)?.colors ?? around.value.colors, dither: dither ?? around.value.dither, dots: dots ?? around.value.dots }
  })
  provide(WORN, worn)
  return worn
}

/** The CSS variables of what was chosen, and only of that. */
export function cssOf({ theme = '', faces = '' }: Wish): Record<string, string> {
  const [colors, pair] = [themeOf(theme)?.colors, pairOf(faces)]
  return { ...(colors ? { ...cssOfColors(colors), 'color-scheme': isDark(colors) ? 'dark' : 'light' } : {}), ...(pair ? cssOfPair(pair) : {}) }
}

/** What meek opens with. */
export const FIRST = { theme: THEMES[0].name, faces: PAIRS[0].name }
