<script setup lang="ts">
import { computed } from 'vue'
import { clamp } from '../knobs'

const props = defineProps<{ name: string; label: string; value: number; lo: number; hi: number; hot?: number; marks: number[] }>()

const SWING = 46
const turn = (v: number) => -SWING + 2 * SWING * clamp((v - props.lo) / (props.hi - props.lo), 0, 1)

function spot(deg: number, radius: number): [number, number] {
  const a = (deg * Math.PI) / 180
  return [120 + radius * Math.sin(a), 152 - radius * Math.cos(a)]
}

const at = (deg: number, radius: number) => spot(deg, radius).map((v) => v.toFixed(1)).join(' ')
const bow = (a: number, b: number, radius: number) => `M${at(a, radius)}A${radius} ${radius} 0 0 1 ${at(b, radius)}`
const red = (v: number) => (props.hot !== undefined && v > props.hot ? '#C4260B' : '#15171A')
const labels = computed(() =>
  props.marks.map((v) => {
    const [x, y] = spot(turn(v), 124)
    return { v: Math.abs(v), d: `M${at(turn(v), 104)}L${at(turn(v), 113)}`, x, y: y + 4, ink: red(v) }
  }),
)
</script>

<template>
  <svg class="vu" role="img" :aria-label="label" viewBox="0 0 240 160">
    <path :d="bow(-SWING, SWING, 104)" fill="none" stroke="#15171A" stroke-width="2.5" />
    <path v-if="hot !== undefined" :d="bow(turn(hot), SWING, 107)" fill="none" stroke="#C4260B" stroke-width="7" />
    <template v-for="m in labels" :key="m.v">
      <path :d="m.d" :stroke="m.ink" stroke-width="2.5" />
      <text :x="m.x" :y="m.y" text-anchor="middle" :fill="m.ink" font-size="15" font-weight="700">{{ m.v }}</text>
    </template>
    <text x="120" y="112" text-anchor="middle" fill="#15171A" font-size="17" font-weight="700">{{ name }}</text>
    <path class="needle" d="M120 152V38" stroke="#15171A" stroke-width="3" stroke-linecap="round" :style="{ transform: `rotate(${turn(value).toFixed(2)}deg)` }" />
    <circle cx="120" cy="156" r="16" fill="#15171A" />
  </svg>
</template>

<style scoped>
.vu {
  display: block;
  min-width: 0;
  border-radius: 10px;
  background: #f5dfa0;
  box-shadow: 0 0 0 5px var(--ink);
}
.needle {
  transform-box: view-box;
  transform-origin: 120px 152px;
  transition: transform 180ms ease-out;
}
</style>
