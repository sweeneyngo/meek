<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'

export type Row = { name: string; about: string; value: string }

const TWO = 'rows takes: [02] first chain 3 off, 01 dry 8 off'

/** A name, what stands about it, and the number it ends in. */
function rowOf({ name, about }: { name: string; about: string }): Row {
  const [, line = about, value = ''] = /^(.*?)\s*(\d+ (?:off|%))$/.exec(about) ?? []
  return { name, about: line, value }
}

export const part: Part = {
  about: 'A short table where every row is a button: a name, a line about it, and one number at the end.',
  start: TWO,
  read(rest) {
    const read = readChoices(rest, true)
    if (!read) return TWO
    return { label: read.label, items: read.items.map(rowOf), modelValue: read.items.find(({ isOn }) => isOn)?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked, true),
}
</script>

<script setup lang="ts">
defineProps<{ label?: string; items: readonly Row[] }>()
/** What goes inside stands under the chosen row. */
defineSlots<{ default?: () => unknown }>()
/** `pick` is said for every press, also on the row that is chosen. */
const emit = defineEmits<{ pick: [name: string] }>()
const chosen = defineModel<string | undefined>()

function press(name: string) {
  chosen.value = name
  emit('pick', name)
}
</script>

<template>
  <ul class="rows" :aria-label="label ?? 'rows'">
    <li v-for="row in items" :key="row.name">
      <button type="button" :aria-pressed="chosen === row.name" @click="press(row.name)">
        <span>{{ row.name }}</span><span class="about">{{ row.about }}</span><span>{{ row.value }}</span>
      </button>
      <div v-if="chosen === row.name && $slots.default" class="under"><slot /></div>
    </li>
  </ul>
</template>

<style scoped>
.rows {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
li,
button {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
}
/* It has columns of its own. */
.under {
  grid-column: 1 / -1;
  min-width: 0;
  padding: var(--space-4) 0 var(--space-8);
}
button {
  gap: 0 var(--space-10);
  align-items: center;
  min-height: var(--control);
  padding: var(--space-4) var(--space-8);
  text-align: left;
}
/* No button breaks its words by itself. This line may be long, and none of it may be lost. */
.about {
  white-space: normal;
  color: var(--dim);
}
[aria-pressed='true'] {
  background: var(--ink);
}
[aria-pressed='true'] span {
  color: var(--bg);
}
@media (hover: none), (max-width: 560px) {
  button {
    min-height: 44px;
  }
}
</style>
