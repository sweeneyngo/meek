<script lang="ts">
import type { Part } from './part'

type Kind = 'main' | 'chosen' | 'plain' | 'bare'
/** What a screen is for. Nothing else gets your color as its ground. */
const MAIN = ['match', 'take all']

export const part: Part = {
  about: 'A word you press. Only match and take all have your color, and white is one that is on.',
  start: 'button match\nbutton [play]\nbutton undo',
  read(rest) {
    const on = /^\[(.+)\]$/.exec(rest)?.[1]
    if (rest === '') return 'button match'
    return on === undefined ? { text: rest, kind: MAIN.includes(rest) ? 'main' : 'plain' } : { text: on, kind: 'chosen' }
  },
}
</script>

<script setup lang="ts">
withDefaults(defineProps<{ text: string; kind?: Kind }>(), { kind: 'plain' })
</script>

<template>
  <button type="button" :class="kind">{{ text }}</button>
</template>

<style scoped>
button {
  flex: none;
  height: var(--control);
  padding: 0 var(--space-8);
}
.main {
  background: var(--you);
  color: var(--bg);
}
.chosen {
  background: var(--ink);
  color: var(--bg);
}
.plain {
  border: var(--edge) solid var(--line);
}
</style>
