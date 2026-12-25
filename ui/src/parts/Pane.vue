<script lang="ts">
import type { Part } from './part'

export const part: Part = {
  about: 'A frame with a title bar. Everything on a screen lives in one.',
  start: 'pane against the original\n  picture words\n  note Yours is filled, the original is a line.',
  read: (rest) => (rest === '' ? 'pane against the original' : { title: rest }),
  holds: true,
}
</script>

<script setup lang="ts">
defineProps<{
  title: string
  /** What is inside goes right up to the frame and fills it. */
  isFull?: boolean
  /** It has a cross in its title bar. */
  isClosable?: boolean
}>()
defineEmits<{ close: [] }>()
</script>

<template>
  <section class="pane" :aria-label="title">
    <div class="bar">
      <slot name="bar">{{ title }}</slot>
      <button v-if="isClosable" type="button" class="close" :aria-label="`close ${title}`" @click="$emit('close')">×</button>
    </div>
    <div class="body" :class="{ full: isFull }"><slot /></div>
  </section>
</template>

<style scoped>
.pane {
  min-width: 0;
  display: flex;
  flex-direction: column;
  border: var(--edge) solid var(--line);
}
.bar {
  flex: none;
  height: var(--title-bar);
  padding: 0 6px 2px;
  overflow: hidden;
  background: var(--bar);
  color: var(--on-bar);
  font: var(--title-weight) var(--title-width) var(--title-size) / 22px var(--title-font);
  text-transform: uppercase;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.close {
  position: relative;
  float: right;
  min-width: var(--title-bar);
  height: 100%;
  color: inherit;
  font: inherit;
}
.body {
  flex: 1;
  min-width: 0;
  padding: var(--space-10);
}
/* A thumb needs more room than a mouse, and it is drawn no larger. */
@media (hover: none), (max-width: 560px) {
  .bar {
    overflow: visible;
  }
  .close::after {
    content: '';
    position: absolute;
    inset: calc(50% - 22px) 0;
    min-width: 44px;
  }
}
.full {
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
}
</style>
