<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'

export const part: Part = {
  about: 'Two to six words you pick between, always in view.',
  start: 'words hear original [you] dry\nwords how close: loose, [close enough], exact',
  read(rest) {
    const read = readChoices(rest)
    if (!read) return 'words hear original [you] dry'
    return { label: read.label, items: read.items.map(({ name }) => name), modelValue: read.items.find(({ isOn }) => isOn)?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked),
}
</script>

<script setup lang="ts">
defineProps<{ label: string; items: readonly string[]; modelValue?: string | undefined }>()
/** Also when it is the chosen one that is pressed: whoever listens may write it down. */
defineEmits<{ 'update:modelValue': [picked: string] }>()
</script>

<template>
  <div class="words" role="group" :aria-label="label">
    <span class="label">{{ label }}</span>
    <button v-for="item in items" :key="item" type="button" :aria-pressed="modelValue === item" @click="$emit('update:modelValue', item)">{{ item }}</button>
  </div>
</template>

<style scoped>
.words {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  white-space: nowrap;
}
.label {
  padding-right: var(--space-6);
}
button {
  min-height: var(--control);
  padding: 0 7px;
  color: var(--dim);
}
[aria-pressed='true'] {
  background: var(--ink);
  color: var(--bg);
}
</style>
