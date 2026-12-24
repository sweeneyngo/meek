<script lang="ts">
import { PAINTS } from './paints'
import { type Part, readChoices } from './part'

export const part: Part = {
  about: 'The big picture on a screen, with what its colors mean, a few numbers along the bottom, and where the song is.',
  start: 'plot words: 0:08, 0:12, 0:16, 0:20',
  read(rest) {
    const read = readChoices(rest)
    const drawn = PAINTS.get(read?.label ?? rest)
    if (!drawn) return 'plot words: 0:08, 0:12, 0:16, 0:20'
    const names = read?.items.map(({ name }) => name) ?? []
    return { ...drawn, axis: names.map((label, i) => ({ at: i / names.length, label })), head: 0.4 }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import Picture from './Picture.vue'
import type { Paint } from './screen'
import { seeking } from './seek'

type Mark = { at: number; label: string }
defineProps<{
  paint: Paint
  label: string
  /** Numbers along the bottom, each at its place from 0 to 1. */
  axis?: readonly Mark[]
  /** Numbers up the right side. */
  scale?: readonly Mark[]
  /** Where the song is. Between 0 and 1 it is in the picture. */
  head: number
}>()
/** Where to go, and whether that is a new press or a drag that goes on. */
const emit = defineEmits<{ seek: [at: number, isNew: boolean] }>()
const time = seeking((at, isNew) => emit('seek', at, isNew))
</script>

<template>
  <div class="plot" v-on="time">
    <Picture :paint="paint" :label="label" />
    <div class="key"><span class="original">original</span> <span class="you">you</span></div>
    <span v-for="{ at, label: name } in axis" :key="at" class="axis" :style="{ left: `${100 * at}%` }">{{ name }}</span>
    <span v-for="{ at, label: name } in scale" :key="at" class="mark" :style="{ bottom: `${100 * at}%` }">{{ name }}</span>
    <span v-if="head >= 0 && head <= 1" class="head" aria-hidden="true" :style="{ left: `${100 * head}%` }" />
  </div>
</template>

<style scoped>
.plot {
  container-type: inline-size;
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 160px;
  cursor: text;
  touch-action: none;
}
canvas {
  position: absolute;
  height: 100%;
}
.key,
.axis,
.mark {
  position: absolute;
  padding: 0 var(--space-6);
  background: var(--bg);
  pointer-events: none;
}
.key {
  top: var(--space-6);
  left: var(--space-6);
}
.original {
  color: var(--original);
}
.you {
  color: var(--you);
}
.axis {
  bottom: 0;
}
.mark {
  right: 0;
  translate: 0 50%;
}
.axis,
.mark {
  color: var(--dim);
}
/* Every other time is enough where they would run into each other. */
@container (max-width: 380px) {
  :nth-child(even of .axis) {
    display: none;
  }
}
.head {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ink);
  pointer-events: none;
}
</style>
