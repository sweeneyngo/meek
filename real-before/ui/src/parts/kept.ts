import { type Ref, ref, watch, watchEffect } from 'vue'
import { DITHERS, type Dither } from './screen'
import { themeOf } from './themes'
import { pairOf } from './typefaces'
import { FIRST, cssOf, wear } from './wear'

/** A choice that is still there after a reload, where the browser allows it. */
export function kept(key: string, first: string, fits: (value: string) => boolean = () => true): Ref<string> {
  let was: string | null = null
  try {
    was = localStorage.getItem(key)
  } catch {
    // Some private windows keep nothing.
  }
  const now = ref(was !== null && fits(was) ? was : first)
  watch(now, (value) => {
    try {
      localStorage.setItem(key, value)
    } catch {
      // The same.
    }
  })
  return now
}

export const DOTS = ['2', '3', '4', '5']
const isDither = (name: string): name is Dither => name in DITHERS

/** The look someone picked, worn by the whole page. The guides on the same site wear the same theme. */
export function keptLook() {
  const theme = kept('meek guides theme', FIRST.theme, (name) => themeOf(name) !== undefined)
  const faces = kept('meek faces', FIRST.faces, (name) => pairOf(name) !== undefined)
  const dither = kept('meek dither', 'bayer', isDither)
  const dots = kept('meek dots', '3', (size) => DOTS.includes(size))
  wear(() => ({ theme: theme.value, dither: isDither(dither.value) ? dither.value : undefined, dots: Number(dots.value) }))
  watchEffect(() => {
    for (const [name, value] of Object.entries(cssOf({ theme: theme.value, faces: faces.value }))) document.documentElement.style.setProperty(name, value)
  })
  return { theme, faces, dither, dots }
}
