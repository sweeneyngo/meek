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
  /** With these, its title is a list of what it can show instead of its own `kind`. */
  kinds?: readonly string[] | undefined
  kind?: string | undefined
  /** No frame and no title, for one thing that has the whole screen. */
  isBare?: boolean
}>()
const emit = defineEmits<{ close: []; turn: [kind: string] }>()
function pick({ target }: Event) {
  if (target instanceof HTMLSelectElement) emit('turn', target.value)
}
</script>

<template>
  <section class="pane" :class="{ bare: isBare }" :aria-label="title">
    <div v-if="!isBare" class="bar">
      <span v-if="kinds" class="kinds">
        <select :aria-label="`${title}, or another pane in its place`" :value="kind" @change="pick">
          <option v-for="one in kinds" :key="one" :value="one">{{ one === kind ? title : one }}</option>
        </select>
        <span class="arrow" aria-hidden="true">▼</span>
      </span>
      <template v-else>{{ title }}</template>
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
.bare {
  border: 0;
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
.kinds {
  position: relative;
  display: inline-block;
  max-width: 100%;
  height: 100%;
}
select {
  max-width: 100%;
  height: 22px;
  padding: 0 24px 0 0;
  appearance: none;
  field-sizing: content;
  text-transform: inherit;
  text-overflow: ellipsis;
}
option {
  background: var(--bg);
  color: var(--ink);
  font: var(--text-weight) var(--text-size) / var(--text-line) var(--text-font);
  text-transform: none;
}
.arrow {
  position: absolute;
  right: 4px;
  top: 0;
  pointer-events: none;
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
  select {
    height: 44px;
    margin: -11px 0;
  }
}
.full {
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
}
</style>
