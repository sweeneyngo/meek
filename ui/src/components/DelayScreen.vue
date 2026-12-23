<script setup lang="ts">
import { computed } from 'vue'
import { SILENT } from '../desk'
import { drop } from '../pictures'
import type { Echo, Repeats } from '../types'
import ScreenView from './ScreenView.vue'

const props = defineProps<{ original: Echo | null; yours: Repeats; matched: boolean }>()
const emit = defineEmits<{ move: [louder: number, longer: number] }>()

const COUNT = 4
const FLOOR = -40
const FIRST = 30

type Hit = { t: number; level: number }
const span = computed(() => Math.max(props.original?.ms ?? 0, props.yours.ms) * (COUNT + 0.6))
const repeats = (ms: number, level: number, feedback: number): Hit[] => Array.from({ length: COUNT }, (_, i) => ({ t: (i + 1) * ms, level: level + i * feedback }))
const theirs = computed(() => (props.original ? repeats(props.original.ms, props.original.level ?? -14, props.original.feedback ?? -8) : []))
const mine = computed(() => (props.yours.level > SILENT + 0.2 ? repeats(props.yours.ms, props.yours.level, props.yours.feedback) : []))
const x = (t: number, w: number) => FIRST + (t / span.value) * (w - FIRST)
const y = (level: number, h: number) => drop(4, 4 - FLOOR, h)(level)
let shape = { w: 1, h: 1 }
const seen = (w: number, h: number) => {
  shape = { w, h }
  return y(0, h)
}
</script>

<template>
  <ScreenView
    v-slot="{ w, h }"
    label="A word and its repeats, the original's outlined. Drag to change yours."
    @drag="(dx, dy) => emit('move', (-dy * -FLOOR) / shape.h, dx / shape.w)"
  >
    <rect :x="FIRST - 14" :y="seen(w, h)" width="28" :height="h" fill="var(--bone)" />
    <rect v-for="e in mine" :key="`mine ${e.t}`" :x="x(e.t, w) - 11" :y="y(e.level, h)" width="22" :height="h" :fill="matched ? 'var(--match)' : 'var(--off)'" />
    <rect
      v-for="e in theirs"
      :key="`theirs ${e.t}`"
      :x="x(e.t, w) - 15"
      :y="y(e.level, h)"
      width="30"
      :height="h"
      fill="var(--original)"
      fill-opacity="0.16"
      stroke="var(--original)"
      stroke-width="2.5"
    />
  </ScreenView>
</template>
