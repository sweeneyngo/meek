<script lang="ts">
import type { Change } from '../blocks'
import { drawnBlock } from './drawn-blocks'
import type { Part } from './part'

const WORKS = 'suggestion comp 2 fewer off: threshold 0.0 dB → -24.0 dB, ratio 3.0:1 → 4.0:1'
/** `threshold 0.0 dB → -24.0 dB`. With nothing before the arrow it is new, and with nothing after it, it goes. */
function readChange(text: string): Change | null {
  const [, name, was = '', is = ''] = /^(\S+)(?: (.*?))? ?→ ?(.*)$/.exec(text.trim()) ?? []
  return name === undefined ? null : { name, was, is }
}

export const part: Part = {
  about: 'What meek would change in one block: each value before and after, and how much closer that gets you.',
  start: WORKS,
  read(rest) {
    const [, name = '', gain, body = ''] = /^(\w+) (.+?): (.+)$/.exec(rest) ?? []
    const [block, changes] = [drawnBlock(name, ''), body.split(', ').map(readChange)]
    return !block || changes.includes(null) ? WORKS : { name, jp: block.jp, gain, changes }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
defineProps<{ name: string; jp: string; gain: string; changes: readonly Change[]; isOpen?: boolean }>()
defineEmits<{ open: []; take: []; keep: [] }>()
</script>

<template>
  <div class="suggestion" role="group" :class="{ chosen: isOpen }" :aria-label="`what meek would change in ${name}`">
    <div class="head">
      <button type="button" :aria-label="`open ${name}`" :aria-current="isOpen" @click="$emit('open')">
        <span class="name">{{ name }}</span> <span class="jp" lang="ja">{{ jp }}</span>
      </button>
      <span>{{ gain }}</span>
    </div>
    <ul>
      <li v-for="change in changes" :key="change.name">
        <span class="dim">{{ change.name }}</span>
        <span>
          <span v-if="change.was" class="was">{{ change.was }}</span>
          <span class="dim">{{ change.was && change.is ? ' → ' : change.is ? '+ ' : ' goes' }}</span>
          <span v-if="change.is" class="is">{{ change.is }}</span>
        </span>
      </li>
    </ul>
    <div class="foot">
      <button type="button" :aria-label="`take it: ${name}`" @click="$emit('take')">take it</button>
      <button type="button" class="dim" :aria-label="`keep mine: ${name}`" @click="$emit('keep')">keep mine</button>
    </div>
  </div>
</template>

<style scoped>
.suggestion {
  flex: none;
  min-width: 0;
  border: var(--edge) solid var(--line);
}
.chosen {
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--ink);
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  background: var(--low);
}
.head button {
  flex: 1;
  min-height: var(--control);
  padding: 0 var(--space-8);
  text-align: left;
}
.head > span {
  padding: 0 var(--space-8);
}
.name {
  color: var(--you);
  font: var(--title-weight) var(--title-width) var(--title-size) / 22px var(--title-font);
  text-transform: uppercase;
}
.jp,
.dim {
  color: var(--dim);
}
.jp {
  font-family: var(--jp-font);
}
ul {
  margin: 0;
  padding: var(--space-4) var(--space-8);
  list-style: none;
}
li {
  display: flex;
  gap: var(--space-8);
  line-height: 21px;
}
li > :first-child {
  flex: 0 0 10ch;
}
li > :last-child {
  min-width: 0;
}
.was {
  color: var(--you);
}
.is {
  color: var(--original);
}
.foot {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-top: var(--edge) solid var(--line);
}
.foot button {
  min-height: var(--control);
}
.foot button + button {
  border-left: var(--edge) solid var(--line);
}
@media (hover: none), (max-width: 560px) {
  .head button,
  .foot button {
    min-height: 44px;
  }
}
</style>
