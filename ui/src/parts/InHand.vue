<script lang="ts">
import { reactive } from 'vue'
import type { Part } from './part'

const WORKS = 'inhand threshold -14.0 dB meek -24.6 dB'

export const part: Part = {
  about: 'The knob a thumb has hold of, above all of them, so that its number can be read.',
  start: `${WORKS}\ninhand ratio 3.1:1`,
  read(rest) {
    const { label, text, target } = /^(?<label>\S+) (?<text>.+?)(?: meek (?<target>.+))?$/.exec(rest)?.groups ?? {}
    if (label === undefined) return WORKS
    const hand = reactive({ label, text, targetText: target })
    return Object.assign(hand, { onTake: () => Object.assign(hand, { text: target ?? hand.text, targetText: undefined }) })
  },
  isWide: true,
}
</script>

<script setup lang="ts">
defineProps<{
  label: string
  text: string
  /** Where meek would set it. Without it there is nothing to take, and its place stays, or `+` would slide under the thumb. */
  targetText?: string | undefined
}>()
const emit = defineEmits<{ step: [by: 1 | -1]; type: []; take: [] }>()
</script>

<template>
  <div class="in-hand" role="group" :aria-label="`${label}, in hand`">
    <button type="button" :aria-label="`${label}, a little less`" @click="emit('step', -1)">-</button>
    <button type="button" class="value" :aria-label="`Type a value for ${label}, now ${text}`" @click="emit('type')"><span class="label">{{ label }}</span><span class="number">{{ text }}</span></button>
    <button type="button" :aria-label="`${label}, a little more`" @click="emit('step', 1)">+</button>
    <button v-if="targetText" type="button" class="target" :aria-label="`→ ${targetText}, take what meek would pick for ${label}`" @click="emit('take')">→ {{ targetText }}</button>
    <span v-else class="target" />
  </div>
</template>

<style scoped>
.in-hand {
  flex: none;
  min-width: 0;
  height: 44px;
  display: flex;
  background: var(--low);
  white-space: nowrap;
  container-type: inline-size;
}
button {
  flex: none;
  min-width: 44px;
  padding: 0 var(--space-8);
}
button:focus-visible {
  outline-offset: -2px;
}
.value {
  flex: 1;
  min-width: 0;
  padding: 0;
  overflow: hidden;
}
.value span {
  display: block;
  line-height: 15px;
}
.label {
  color: var(--dim);
}
.value .number {
  font-size: 1.5em;
  line-height: 23px;
}
/* `→ -26.6 dB`, with an arrow that some faces draw twice as wide. */
.target {
  flex: none;
  min-width: calc(9ch + 36px);
  color: var(--original);
}
/* A large value and the target don't both fit: then the number is as small as the rest. */
@container (max-width: calc(21ch + 124px)) {
  .value .number {
    font-size: 1em;
  }
  .target {
    min-width: calc(9ch + 28px);
    padding: 0 var(--space-4);
  }
}
</style>
