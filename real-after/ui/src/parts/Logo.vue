<script lang="ts">
import star from '../../../docs/logo/star.txt?raw'
import type { Part } from './part'

/** Your half of the star on 16 dots, the smallest size in the file. The original's is the same half, turned around. */
const HALF = (star.trimEnd().split('\n\n').at(-1) ?? '')
  .split('\n')
  .flatMap((row, y) => [...row.matchAll(/#+/g)].map(({ index, 0: dots }) => `M${index} ${y}h${dots.length}v1h-${dots.length}z`))
  .join('')

export const part: Part = {
  about: 'Meek’s star, with or without the name. Your half has your color, and the other half is the same one turned around.',
  start: 'logo meek\nlogo star',
  read: (rest) => (rest === 'meek' || rest === 'star' ? { isNamed: rest === 'meek' } : 'logo meek'),
}
</script>

<script setup lang="ts">
defineProps<{ isNamed: boolean }>()
</script>

<template>
  <span class="logo">
    <svg viewBox="0 0 16 16" role="img" aria-label="meek">
      <path :d="HALF" class="you" />
      <path :d="HALF" class="original" transform="rotate(180 8 8)" />
    </svg>
    <span v-if="isNamed" aria-hidden="true">meek</span>
  </span>
</template>

<style scoped>
.logo {
  display: inline-flex;
  align-items: center;
  gap: var(--space-8);
  font: var(--title-weight) var(--title-width) calc(var(--title-size) * 2) / 28px var(--title-font);
  text-transform: uppercase;
}
/* 16 dots, two pixels each. */
svg {
  flex: none;
  width: 32px;
  height: 32px;
  shape-rendering: crispEdges;
}
.you {
  fill: var(--you);
}
.original {
  fill: var(--original);
}
</style>
