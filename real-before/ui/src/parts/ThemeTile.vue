<script lang="ts">
import type { Part } from './part'
import { themeOf } from './themes'

export const part: Part = {
  about: 'A theme in its own colors: screen, text, frames, you and the original.',
  start: 'themetile [signal]\nthemetile phosphor\nthemetile paper',
  read(rest) {
    const [, on, off = ''] = /^(?:\[(\w+)\]|(\w+))$/.exec(rest) ?? []
    const theme = on ?? off
    return themeOf(theme) ? { theme, modelValue: on !== undefined } : 'themetile [signal]'
  },
  write: (rest, picked) => (picked === true ? `[${rest.replace(/[[\]]/g, '')}]` : rest.replace(/[[\]]/g, '')),
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { cssOfColors } from './themes'

const props = defineProps<{ theme: string }>()
const chosen = defineModel<boolean>({ default: false })
const look = computed(() => themeOf(props.theme))
</script>

<template>
  <button v-if="look" type="button" :aria-pressed="chosen" :title="look.mood" @click="chosen = !chosen">
    <span class="tile" :style="cssOfColors(look.colors)">
      {{ theme }}<span class="three" aria-hidden="true"><i class="bar" /><i class="you" /><i class="original" /></span>
    </span>
  </button>
</template>

<style scoped>
/* That it is chosen belongs to the screen around it, and everything else to the theme it shows. */
button {
  min-width: 0;
}
button:hover {
  box-shadow: none;
}
button:hover .tile {
  border-color: var(--ink);
}
button[aria-pressed='true'] {
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--ink);
}
/* Around the ring that says chosen, not on it. */
button[aria-pressed='true']:focus-visible {
  outline-offset: 5px;
}
.tile {
  height: var(--control);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-6);
  padding: 0 var(--space-6);
  border: var(--edge) solid var(--line);
  background: var(--bg);
  color: var(--ink);
}
.three {
  flex: none;
  display: flex;
  height: 14px;
}
i {
  width: 8px;
}
.bar {
  background: var(--bar);
}
.you {
  background: var(--you);
}
.original {
  background: var(--original);
}
</style>
