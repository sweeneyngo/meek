<script lang="ts">
import { drawnChain } from './drawn-blocks'
import { type Part, writeChoices } from './part'

export const part: Part = {
  about: 'The chain as one line of text, for a screen that is left to one block.',
  start: 'pipe vocal: eq dull, [comp] uneven, verb too dry, echo off, fader match',
  read: (rest) => drawnChain(rest) ?? 'pipe vocal: eq dull, [comp] uneven, verb too dry, fader match',
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}
</script>

<script setup lang="ts">
import { type Block, SENDS } from './stamps'

/** `modelValue` is the open block. */
defineProps<{ label: string; items: readonly Block[]; modelValue?: string | undefined }>()
defineEmits<{ 'update:modelValue': [name: string] }>()
</script>

<template>
  <div class="pipe" role="group" :aria-label="label">
    <span class="end" aria-hidden="true">vocal</span>
    <template v-for="item in items" :key="item.name">
      <span class="end" aria-hidden="true">{{ SENDS.includes(item.name) ? '>' : '|' }}</span>
      <button type="button" :class="{ off: !item.isOn }" :aria-label="`open ${item.name}, ${item.value}, ${item.word}`" :aria-pressed="modelValue === item.name" @click="$emit('update:modelValue', item.name)">
        <span class="name">{{ item.name }}</span>
        <span class="value">{{ item.value }}</span>
      </button>
    </template>
    <span class="end" aria-hidden="true">= mix</span>
  </div>
</template>

<style scoped>
.pipe {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-wrap: wrap;
  align-content: safe center;
  justify-content: center;
  gap: var(--space-4) 0;
  overflow-y: auto;
  padding: var(--space-8);
}
.end,
.name {
  padding: 0 var(--space-6);
  font-size: 1.5em;
  line-height: 30px;
}
.end,
.value {
  color: var(--dim);
}
button {
  min-width: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.value {
  padding: 0 var(--space-6);
}
.off .name {
  color: var(--dim);
  text-decoration: line-through;
}
[aria-pressed='true'] {
  background: var(--ink);
}
[aria-pressed='true'] span {
  color: var(--bg);
}
</style>
