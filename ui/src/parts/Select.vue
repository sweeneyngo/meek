<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'

export const part: Part = {
  about: 'The browser’s own list with meek’s border and arrow, for more than six choices.',
  start: 'select theme signal [amber] phosphor ice cobalt violet dusk',
  read(rest) {
    const read = readChoices(rest)
    if (!read) return 'select theme signal [amber] ice'
    return { label: read.label, items: read.items.map(({ name }) => name), modelValue: (read.items.find(({ isOn }) => isOn) ?? read.items[0])?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked),
}
</script>

<script setup lang="ts">
/** `notes` is what there is to say about an item, behind its name. */
defineProps<{ label: string; items: readonly string[]; notes?: Readonly<Record<string, string>> }>()
const picked = defineModel<string | undefined>()
</script>

<template>
  <span class="select">
    <select v-model="picked" :aria-label="label">
      <option v-for="item in items" :key="item" :value="item">{{ notes?.[item] ? `${item} (${notes[item]})` : item }}</option>
    </select>
    <span class="arrow" aria-hidden="true">▼</span>
  </span>
</template>

<style scoped>
.select {
  position: relative;
  display: inline-block;
  max-width: 100%;
  border: var(--edge) solid var(--line);
}
select {
  display: block;
  max-width: 100%;
  height: var(--title-bar);
  padding: 0 29px 0 7px;
  appearance: none;
  text-overflow: ellipsis;
}
option {
  background: var(--bg);
  color: var(--ink);
}
.arrow {
  position: absolute;
  right: 6px;
  top: 2px;
  pointer-events: none;
}
</style>
