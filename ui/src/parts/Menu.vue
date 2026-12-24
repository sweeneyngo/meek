<script lang="ts">
import { type Choice, type Part, readChoices, writeChoices } from './part'

export const part: Part = {
  about: 'A boxed list. The heavy top edge says: pick one.',
  start: 'menu add a block: comp evens out words, [deess] softens s and t, gate closes between words',
  read(rest) {
    const read = readChoices(rest, true)
    if (!read) return 'menu add a block: comp evens out words, gate closes between words'
    return { label: read.label, items: read.items, modelValue: read.items.find(({ isOn }) => isOn)?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked, true),
}
</script>

<script setup lang="ts">
defineProps<{ label: string; items: readonly Pick<Choice, 'name' | 'about'>[] }>()
const picked = defineModel<string | undefined>()
</script>

<template>
  <div class="menu" role="group" :aria-label="label">
    <button v-for="{ name, about } in items" :key="name" type="button" :aria-pressed="picked === name" @click="picked = name">
      <span class="name">{{ name }}</span><span class="about">{{ about }}</span>
    </button>
  </div>
</template>

<style scoped>
.menu {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  border: var(--edge) solid var(--bar);
  border-top-width: var(--menu-top);
}
button {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  gap: 0 var(--space-16);
  align-items: center;
  min-height: 26px;
  padding: 0 var(--space-8);
  text-align: left;
  white-space: normal;
}
.name {
  color: var(--you);
}
[aria-pressed='true'] {
  background: var(--ink);
}
[aria-pressed='true'] span {
  color: var(--bg);
}
</style>
