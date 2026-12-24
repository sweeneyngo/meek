<script setup lang="ts">
import { computed } from 'vue'
import { type Point, area, drop, line } from '../pictures'
import type { Num, Report } from '../types'
import ScreenView from './ScreenView.vue'

const props = defineProps<{ report: Report; matched: boolean }>()
const emit = defineEmits<{ move: [louder: number, longer: number] }>()

const SECONDS = 1.6
const STOP = 0.18
const FLOOR = -46
/** meek reads a reverb's level around this long after a word stops. */
const READ = 0.2
const USUAL = 1.5

type Tail = { level: Num; decay: number }
const reading = (key: string, whose: 'orig' | 'yours') => props.report.space.find((r) => r.key === key)?.[whose] ?? null
const tail = (whose: 'orig' | 'yours'): Tail => ({ level: reading('tail_early', whose), decay: reading('tail_rt60', whose) ?? USUAL })
const orig = computed(() => tail('orig'))
const yours = computed(() => tail('yours'))

/** A word that stops, then the room dying away behind it. */
function fade({ level, decay }: Tail, w: number, h: number): Point[] {
  const x = (t: number) => (t / SECONDS) * w
  const y = drop(3, 3 - FLOOR, h)
  const steps = Array.from({ length: 48 }, (_, i) => (i / 47) * (SECONDS - STOP))
  const at = (t: number) => Math.max(-900 * t, (level ?? -60) - (60 * (t - READ)) / decay, FLOOR)
  return [[0, y(0)], [x(STOP), y(0)], ...steps.map((t): Point => [x(STOP + t), y(Math.min(0, at(t)))])]
}

const marks = (w: number) => [0.5, 1].map((t) => ({ x: ((t + STOP) / SECONDS) * w, label: `${t} s` }))
let shape = { w: 1, h: 1 }
const seen = (w: number, h: number) => {
  shape = { w, h }
  return line(fade(yours.value, w, h))
}
</script>

<template>
  <ScreenView
    v-slot="{ w, h }"
    label="How each voice fades after a word stops. Drag to change yours."
    @drag="(dx, dy) => emit('move', (-dy * -FLOOR) / shape.h, (dx * 2) / shape.w)"
  >
    <g v-for="m in marks(w)" :key="m.label">
      <path :d="`M${m.x} 0V${h}`" stroke="#F2F0E8" stroke-opacity="0.13" />
      <text :x="m.x + 5" :y="h - 9">{{ m.label }}</text>
    </g>
    <template v-if="orig.level !== null">
      <path :d="area(fade(orig, w, h), h)" fill="var(--original)" fill-opacity="0.26" />
      <path :d="line(fade(orig, w, h))" fill="none" stroke="var(--original)" stroke-width="1.5" />
    </template>
    <path :d="area(fade(yours, w, h), h)" :fill="matched ? 'var(--match)' : 'var(--off)'" fill-opacity="0.24" />
    <path :d="seen(w, h)" fill="none" :stroke="matched ? 'var(--match)' : 'var(--off)'" stroke-width="3" stroke-linejoin="round" />
  </ScreenView>
</template>
