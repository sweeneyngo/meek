<script lang="ts">
import { drawnChain } from './drawn-blocks'
import { type Part, writeChoices } from './part'

export const part: Part = {
  about: 'Every block in the order the sound takes. Press one to open it, and its square to switch it off.',
  start: 'chain vocal: eq dull, [comp] uneven, verb too dry, echo off, fader match',
  read: (rest) => drawnChain(rest) ?? 'chain vocal: eq dull, [comp] uneven, verb too dry, fader match',
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}
</script>

<script setup lang="ts">
import type { Block } from './stamps'
import BlockStep from './Block.vue'

/** `modelValue` is the open block. Pressing it again opens it again, for whoever listens. */
defineProps<{ label: string; items: readonly Block[]; modelValue?: string | undefined }>()
defineEmits<{ 'update:modelValue': [name: string]; flip: [name: string] }>()
/** What runs beside the voice comes after `>`, and what they all go into after `=`. */
const SENDS = ['verb', 'echo']
const markOf = (items: readonly Block[], i: number) => {
  const [now, before] = [items[i]?.name ?? '', items[i - 1]?.name ?? '']
  if (now === 'fader') return '='
  return SENDS.includes(now) && !SENDS.includes(before) ? '>' : ''
}
</script>

<template>
  <div class="chain" role="group" :aria-label="label">
    <template v-for="(item, i) in items" :key="item.name">
      <span v-if="markOf(items, i)" class="mark" aria-hidden="true">{{ markOf(items, i) }}</span>
      <BlockStep v-bind="item" :model-value="modelValue === item.name" @update:model-value="$emit('update:modelValue', item.name)" @flip="$emit('flip', item.name)" />
    </template>
  </div>
</template>

<style scoped>
.chain {
  flex: 1;
  min-width: 0;
  /* The least that leaves room for a picture. */
  min-height: 116px;
  display: flex;
  align-items: stretch;
  gap: 14px;
  padding: var(--space-8);
  overflow: auto hidden;
}
/* They are as high as the chain. */
.chain > * {
  min-height: 0;
}
.mark {
  align-self: center;
  color: var(--dim);
  font-size: 1.75em;
}
</style>
