<script lang="ts">
import type { Part } from './part'
import { pairOf } from './typefaces'

export const part: Part = {
  about: 'A pair of typefaces on a title bar and a reading, with the characters that weak ones get wrong.',
  start: 'typetile [pixel]\ntypetile terminal\ntypetile cockpit',
  read(rest) {
    const [, on, off = ''] = /^(?:\[(\w+)\]|(\w+))$/.exec(rest) ?? []
    const faces = on ?? off
    return pairOf(faces) ? { faces, modelValue: on !== undefined } : 'typetile [pixel]'
  },
  write: (rest, picked) => (picked === true ? `[${rest.replace(/[[\]]/g, '')}]` : rest.replace(/[[\]]/g, '')),
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { cssOfPair } from './typefaces'

const props = defineProps<{ faces: string }>()
const chosen = defineModel<boolean>({ default: false })
const pair = computed(() => pairOf(props.faces))
</script>

<template>
  <button v-if="pair" type="button" :aria-pressed="chosen" :title="pair.mood" :aria-label="`${faces}: ${pair.mood}`" :style="cssOfPair(pair)" @click="chosen = !chosen">
    <span class="frame">
      <span class="bar">{{ faces }}</span>
      <span class="body"><span class="you">-24.6 dB</span><span>fet 4:1</span></span>
    </span>
  </button>
</template>

<style scoped>
button {
  min-width: 0;
  text-align: left;
}
button:hover {
  box-shadow: none;
}
button:hover .body {
  box-shadow: inset 0 0 0 var(--edge) var(--ink);
}
button[aria-pressed='true'] {
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--ink);
}
/* Around the ring that says chosen, not on it. */
button[aria-pressed='true']:focus-visible {
  outline-offset: 5px;
}
.frame {
  display: block;
  padding: 0 var(--edge) var(--edge);
  background: var(--bar);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 11px), calc(100% - 11px) 100%, 0 100%);
}
.bar {
  display: block;
  height: var(--title-bar);
  padding: 1px 5px 0;
  overflow: hidden;
  color: var(--on-bar);
  font: var(--title-weight) var(--title-width) var(--title-size) / 22px var(--title-font);
  text-transform: uppercase;
}
.body {
  display: block;
  padding: 3px 6px 4px;
  background: var(--bg);
  font: var(--text-weight) var(--text-width) var(--text-size) / 19px var(--text-font);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%);
}
.body span {
  display: block;
}
.you {
  color: var(--you);
}
</style>
