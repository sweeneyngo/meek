<script setup lang="ts">
import { computed } from 'vue'
import type { Played } from '../brain'
import { type Point, area, drop, line, peaks } from '../pictures'
import ScreenView from './ScreenView.vue'

const props = defineProps<{ played: Played; time: number; threshold: number; goal: number | null; matched: boolean }>()
const emit = defineEmits<{ move: [threshold: number] }>()

const SECONDS = 6
const FPS = 100
const SPAN = 48
const DEEPEST = 18

/** One page of the song at a time, so that the picture holds still while the line crosses it. */
const page = computed(() => Math.floor(props.time / SECONDS) * SECONDS)
const top = computed(() => Math.max(...peaks(props.played.heard, 1), -40) + 6)
const cuts = computed(() => props.played.cut.map((v) => -v))

const spread = (values: number[], w: number, y: (v: number) => number): Point[] => values.map((v, i) => [(i * w) / (values.length - 1), y(v)])
const onPage = (curve: Float32Array, w: number) => peaks(curve, Math.max(2, Math.round(w / 3)), page.value * FPS, (page.value + SECONDS) * FPS)
const voice = (w: number, h: number) => area(spread(onPage(props.played.heard, w), w, drop(top.value, SPAN, h)), h)
const taken = (w: number, h: number) =>
  area(
    spread(onPage(cuts.value, w), w, (v) => Math.min(h, (Math.max(0, v) / DEEPEST) * h * 0.62)),
    0,
  )
const y = (v: number, h: number) => drop(top.value, SPAN, h)(v)
let height = 1
const seen = (h: number) => {
  height = h
  return y(props.threshold, h)
}
</script>

<template>
  <ScreenView v-slot="{ w, h }" label="Your voice and the threshold line. Drag the line up or down." @drag="(_, dy) => emit('move', threshold - (dy * SPAN) / height)">
    <path :d="voice(w, h)" :fill="matched ? 'var(--match)' : 'var(--off)'" fill-opacity="0.5" />
    <path :d="taken(w, h)" fill="var(--bone)" fill-opacity="0.92" />
    <path :d="line([[((time - page) / SECONDS) * w, 0], [((time - page) / SECONDS) * w, h]])" stroke="var(--bone)" stroke-opacity="0.6" stroke-width="1.5" />
    <path v-if="goal !== null" :d="`M0 ${y(goal, h)}H${w}`" :stroke="matched ? 'var(--match)' : 'var(--original)'" stroke-width="2.5" stroke-dasharray="6 5" />
    <path :d="`M0 ${seen(h)}H${w}`" stroke="var(--bone)" stroke-width="2.5" />
    <circle :cx="w - 18" :cy="Math.max(13, y(threshold, h))" r="10" fill="var(--steel)" stroke="var(--bone)" stroke-width="2.5" />
  </ScreenView>
</template>
