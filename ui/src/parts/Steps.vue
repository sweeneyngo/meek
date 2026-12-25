<script lang="ts">
import { drawnChain } from './drawn-blocks'
import { type Part, writeChoices } from './part'

export const part: Part = {
  about: 'The chain from top to bottom, for a narrow screen. Each row is large enough for a thumb.',
  start: 'steps vocal: eq dull, [comp] uneven, verb too dry, echo off, fader match',
  read: (rest) => drawnChain(rest) ?? 'steps vocal: eq dull, [comp] uneven, verb too dry, fader match',
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}
</script>

<script setup lang="ts">
import type { Block } from './stamps'
import BlockStep from './Block.vue'

defineProps<{ label: string; items: readonly Block[]; modelValue?: string | undefined }>()
defineEmits<{ 'update:modelValue': [name: string]; flip: [name: string] }>()
</script>

<template>
  <div class="steps" role="group" :aria-label="label">
    <BlockStep v-for="item in items" :key="item.name" v-bind="item" is-row :model-value="modelValue === item.name" @update:model-value="$emit('update:modelValue', item.name)" @flip="$emit('flip', item.name)" />
  </div>
</template>

<style scoped>
.steps {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-8);
  overflow-y: auto;
  overscroll-behavior: contain;
}
/* The rows share the room there is. Without enough of it, they scroll. */
.steps > * {
  flex: 1 0 60px;
  max-height: 96px;
  height: auto;
}
</style>
