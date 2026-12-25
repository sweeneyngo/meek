<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'
import { SENDS } from './stamps'

/** A place to go. One that `waits` needs something else first, such as your vocal. */
export type PathItem = { name: string; isOn?: boolean; waits?: boolean }

const WORKS = 'path the chain: vocal, eq, [comp], verb, echo off, fader, mix'

export const part: Part = {
  about: 'Every place there is on one line, as you would type the chain. It is the way around on a phone.',
  start: WORKS,
  read(rest) {
    const read = readChoices(rest, true)
    if (!read) return WORKS
    return { label: read.label, items: read.items.map(({ name, about }) => ({ name, isOn: about !== 'off' })), modelValue: read.items.find(({ isOn }) => isOn)?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}

/** What stands before a name when the chain is typed. */
function markOf(name: string, i: number): string {
  if (i === 0) return ''
  if (name === 'mix') return '='
  return SENDS.includes(name) ? '>' : '|'
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

/** `modelValue` is where you are. */
const props = defineProps<{ label: string; items: readonly PathItem[]; modelValue?: string | undefined }>()
defineEmits<{ 'update:modelValue': [name: string] }>()

const line = ref<HTMLElement | null>(null)
const middle = (one: Element) => {
  const { left, width } = one.getBoundingClientRect()
  return left + width / 2
}
/** Where you are stays in view when the line is wider than the phone. */
function center() {
  const now = line.value?.querySelector('[aria-current]')
  if (line.value && now) line.value.scrollLeft += middle(now) - middle(line.value)
}
/** Also after the phone was turned, or once a typeface is there. */
const watcher = new ResizeObserver(center)
onMounted(() => {
  if (!line.value) return
  watcher.observe(line.value)
  for (const one of line.value.children) watcher.observe(one)
})
onBeforeUnmount(() => watcher.disconnect())
watch(() => [props.modelValue, props.items.length], center, { flush: 'post' })
</script>

<template>
  <nav ref="line" class="path" :aria-label="label">
    <button v-for="({ name, isOn, waits }, i) in items" :key="name" type="button" :class="{ off: isOn === false }" :aria-current="modelValue === name ? 'page' : undefined" :disabled="waits" @click="$emit('update:modelValue', name)">
      <span v-if="i > 0" class="mark" aria-hidden="true">{{ markOf(name, i) }}</span><span class="word">{{ name }}</span>
    </button>
  </nav>
</template>

<style scoped>
.path {
  min-width: 0;
  display: flex;
  justify-content: space-between;
  padding: 0 var(--space-4);
  overflow-x: auto;
  scrollbar-width: none;
  overscroll-behavior: contain;
}
button {
  flex: 1 0 auto;
  min-width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
}
button:focus-visible {
  outline-offset: -4px;
}
.mark {
  flex: 1 0 auto;
  color: var(--dim);
  text-align: center;
}
.word {
  padding: 0 var(--space-4);
  line-height: var(--control);
}
.off .word {
  color: var(--dim);
  text-decoration: line-through;
}
button:disabled {
  color: var(--dim);
  cursor: default;
  box-shadow: none;
}
[aria-current] .word {
  background: var(--ink);
  color: var(--bg);
}
@media (max-width: 359px) {
  .path {
    padding: 0;
  }
  .word {
    padding: 0 2px;
  }
}
</style>
