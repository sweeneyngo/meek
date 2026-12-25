<script lang="ts">
import type { Entry } from '../record'
import type { Part } from './part'

const WORKS = 'log hear original | comp ratio 3: ratio 4.0:1 → 3.0:1 | ! dots 9: 2, 3, 4, 5'
/** `comp ratio 3: ratio 4.0:1 → 3.0:1` is a command and what came of it, and a `!` in front says that it was refused. */
function readEntry(text: string): Entry {
  const [, wrong, command = '', came = ''] = /^(! ?)?(.*?)(?:: (.*))?$/.exec(text.trim()) ?? []
  return { text: command, came, isWrong: wrong !== undefined }
}

export const part: Part = {
  about: 'Every command, and under it what came of it. The latest is in view.',
  start: WORKS,
  read: (rest) => (rest === '' ? WORKS : { items: rest.split(' | ').map(readEntry) }),
  isWide: true,
}
</script>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

const props = defineProps<{ items: readonly Entry[] }>()
const box = ref<HTMLElement | null>(null)
/** Whoever has scrolled up to read stays there. */
let isAtEnd = true
const follow = ({ scrollTop, clientHeight, scrollHeight }: HTMLElement) => (isAtEnd = scrollTop + clientHeight > scrollHeight - 8)
function toEnd() {
  if (isAtEnd && box.value) box.value.scrollTop = box.value.scrollHeight
}
watch(() => props.items, toEnd, { flush: 'post' })
onMounted(toEnd)
</script>

<template>
  <!-- The last line of the screen says each answer aloud already. -->
  <div ref="box" class="log" role="log" aria-live="off" aria-label="Every command and what came of it" tabindex="0" @scroll="box && follow(box)">
    <p v-if="items.length === 0" class="came">Nothing was done yet. Press / and type a command.</p>
    <div v-for="(item, i) in items" :key="i" class="entry" :class="{ wrong: item.isWrong }">
      <span class="mark" aria-hidden="true">{{ item.isWrong ? '!' : '>' }}</span>
      <span>{{ item.text }}</span>
      <span v-if="item.came || item.times" class="came">{{ item.came || `${item.times} times` }}</span>
    </div>
  </div>
</template>

<style scoped>
.log {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-10);
  overflow-wrap: anywhere;
}
/* Inside its frame, or the ring would be cut off. */
.log:focus-visible {
  outline-offset: -2px;
}
.entry {
  display: grid;
  grid-template-columns: 2ch minmax(0, 1fr);
}
.entry + .entry {
  margin-top: var(--space-8);
}
.mark,
.wrong {
  color: var(--you);
}
.came {
  grid-column: 2;
  color: var(--dim);
}
</style>
