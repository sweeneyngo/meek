<script lang="ts">
import type { Part } from './part'

export const part: Part = {
  about: 'A key and what it does. It can be pressed with the pointer too.',
  start: 'keyhint space play\nkeyhint a original / you\nkeyhint v voice only',
  read(rest) {
    const [, name, text] = /^(\S+)\s+(.+)$/.exec(rest) ?? []
    return name === undefined || text === undefined ? 'keyhint space play' : { name, text }
  },
}
</script>

<script setup lang="ts">
defineProps<{ name: string; text: string }>()
</script>

<template>
  <button type="button">
    <kbd>{{ name }}</kbd> {{ text }}
  </button>
</template>

<style scoped>
button {
  flex: none;
  height: var(--control);
  padding: 0 var(--space-4);
  color: var(--dim);
}
kbd {
  padding: 0 5px;
  background: var(--dim);
  color: var(--bg);
  font: inherit;
}
</style>
