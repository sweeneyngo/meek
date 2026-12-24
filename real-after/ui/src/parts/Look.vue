<script lang="ts">
import type { Part } from './part'
import { themeOf } from './themes'
import { pairOf } from './typefaces'

export const part: Part = {
  about: 'Colors, typefaces and the weave of pictures for everything inside. Put one inside another to compare.',
  start: 'row\n  look amber terminal\n    pane one amber tube\n      words hear original [you] dry\n      button match\n  look ice cockpit\n    pane cold glass\n      words hear original [you] dry\n      button match',
  read(rest) {
    const [theme = '', faces = '', ...more] = rest.split(/\s+/)
    const isKnown = themeOf(theme) !== undefined && (faces === '' || pairOf(faces) !== undefined)
    return isKnown && more.length === 0 ? { theme, faces } : 'look amber terminal'
  },
  holds: true,
}
</script>

<script setup lang="ts">
import { cssOf, wear } from './wear'

const props = defineProps<{
  /** One of the 18 themes, by name. */
  theme?: string | undefined
  /** One of the 12 pairs of typefaces, by name. */
  faces?: string | undefined
  /** What shades are woven from. */
  dither?: 'bayer' | 'dots' | 'lines' | 'noise' | undefined
  /** The size of a dot, 2 to 5 pixels. */
  dots?: number | undefined
  /** Thin dark lines over everything, like a tube. */
  scan?: boolean
}>()
wear(() => props)
</script>

<template>
  <div class="look" :style="cssOf(props)">
    <slot />
    <div v-if="scan" class="scan" aria-hidden="true" />
  </div>
</template>

<style scoped>
.look {
  position: relative;
  background: var(--bg);
  color: var(--ink);
  font: var(--text-weight) var(--text-size) / var(--text-line) var(--text-font);
  font-stretch: var(--text-width);
}
.scan {
  position: absolute;
  inset: 0;
  z-index: 7;
  pointer-events: none;
  background: repeating-linear-gradient(0deg, rgb(0 0 0 / 0.2) 0 1px, transparent 1px 4px);
}
</style>
