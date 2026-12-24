<script setup lang="ts">
import { computed } from 'vue'
import { hz } from '../format'
import { KNOBS, clamp } from '../knobs'
import { CENTERS, type Point, across, area, drop, freqAt, line, response, soften } from '../pictures'
import type { Band } from '../types'
import ScreenView from './ScreenView.vue'

const props = defineProps<{
  tone: { orig: number[]; yours: number[] }
  /** Under this, the picture shows how two singers differ and not how two mixes do. */
  floor: number
  bands: Band[]
  goals: Band[]
  picked: number
  matched: boolean
}>()
const emit = defineEmits<{ pick: [band: number]; move: [band: number, freq: number, gain: number] }>()

const SPAN = 44
const MOST = 15
const NEAR = 26
const MARKS = [100, 200, 500, 1000, 2000, 5000, 10000]

const top = computed(() => Math.max(...props.tone.orig) + 5)
const curve = (values: number[], w: number, h: number): Point[] => {
  const y = drop(top.value, SPAN, h)
  return soften(CENTERS.map((f, i) => [across(f, w), y(values[i] ?? -100)]))
}
const gainAt = (gain: number, h: number) => h / 2 - (gain / MOST) * (h / 2)
const bend = (w: number, h: number): Point[] =>
  Array.from({ length: Math.ceil(w / 5) + 1 }, (_, i) => [i * 5, gainAt(response(props.bands, freqAt(i * 5, w)), h)])
const dot = (b: Band, w: number, h: number): Point => [across(b.freq, w), clamp(gainAt(b.gain, h), 10, h - 10)]
const marks = (w: number) => MARKS.filter((f) => w > 420 || String(f).startsWith('1')).map((f) => ({ x: across(f, w), label: hz(f).replace(' Hz', '').replace(' kHz', 'k') }))

function grab(x: number, y: number, w: number, h: number) {
  const far = (b: Band) => {
    const [a, c] = dot(b, w, h)
    return Math.hypot(a - x, c - y)
  }
  const nearest = props.bands.map((b, i) => ({ i, d: far(b) })).reduce((a, b) => (b.d < a.d ? b : a), { i: props.picked, d: NEAR })
  emit('pick', nearest.i)
}

function drag(dx: number, dy: number, w: number, h: number) {
  const band = props.bands[props.picked]
  if (!band) return
  const { lo, hi } = KNOBS.freq.scale
  const freq = clamp(freqAt(across(band.freq, w) + dx, w), lo, hi)
  emit('move', props.picked, freq, clamp(band.gain - (dy * MOST * 2) / h, -MOST, MOST))
}

let shape = { w: 1, h: 1 }
const seen = (w: number, h: number) => {
  shape = { w, h }
  return `M0 ${h / 2}H${w}`
}
</script>

<template>
  <ScreenView
    v-slot="{ w, h }"
    label="Spectrum of both voices with your EQ on top. Drag a dot to boost or cut."
    @grab="(x, y) => grab(x, y, shape.w, shape.h)"
    @drag="(dx, dy) => drag(dx, dy, shape.w, shape.h)"
  >
    <g v-for="m in marks(w)" :key="m.label">
      <path :d="`M${m.x} 0V${h}`" stroke="#F2F0E8" stroke-opacity="0.13" />
      <text :x="m.x + 5" :y="h - 9">{{ m.label }}</text>
    </g>
    <path :d="area(curve(tone.orig, w, h), h)" fill="var(--original)" fill-opacity="0.26" />
    <path :d="line(curve(tone.orig, w, h))" fill="none" stroke="var(--original)" stroke-width="1.5" />
    <path :d="line(curve(tone.yours, w, h))" fill="none" :stroke="matched ? 'var(--match)' : 'var(--off)'" stroke-width="3" stroke-linejoin="round" />
    <rect :width="across(floor, w)" :height="h" fill="var(--screen)" fill-opacity="0.72" />
    <path :d="seen(w, h)" stroke="#F2F0E8" stroke-opacity="0.2" />
    <path :d="line(bend(w, h))" fill="none" stroke="var(--bone)" stroke-width="2" />
    <circle
      v-for="(b, i) in goals"
      :key="`goal ${i}`"
      :cx="dot(b, w, h)[0]"
      :cy="dot(b, w, h)[1]"
      r="15"
      fill="none"
      :stroke="matched ? 'var(--match)' : 'var(--original)'"
      stroke-width="2.5"
      stroke-dasharray="5 4"
    />
    <g v-for="(b, i) in bands" :key="i">
      <circle :cx="dot(b, w, h)[0]" :cy="dot(b, w, h)[1]" r="11" :fill="i === picked ? 'var(--bone)' : 'var(--steel)'" stroke="var(--bone)" stroke-width="2" />
      <text v-if="bands.length > 1" class="number" :class="{ on: i === picked }" :x="dot(b, w, h)[0]" :y="dot(b, w, h)[1] + 5" text-anchor="middle">{{ i + 1 }}</text>
    </g>
  </ScreenView>
</template>

<style scoped>
.number {
  font-weight: 700;
}
svg .number {
  fill: var(--bone);
}
svg .number.on {
  fill: var(--ink);
}
</style>
