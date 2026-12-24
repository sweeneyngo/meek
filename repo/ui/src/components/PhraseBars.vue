<script setup lang="ts">
import { computed, ref } from 'vue'
import { clamp } from '../knobs'
import { useSize } from '../size'
import type { Report } from '../types'

const props = defineProps<{ report: Report; duration: number; time: number }>()
const emit = defineEmits<{ seek: [time: number] }>()

const MOST = 9
/** Closer than this, nobody hears a line as louder or quieter than it should be. */
const CLOSE = 1.5
const el = ref<HTMLElement | null>(null)
const size = useSize(el)
const x = (t: number) => (t / props.duration) * size.value.w
const y = (db: number) => (size.value.h / 2) * (1 - clamp(db / MOST, -1, 1))
const bars = computed(() =>
  props.report.phrases.map((p) => {
    const off = p.yours - p.orig
    const [a, b] = [y(Math.max(off, 0)), y(Math.min(off, 0))]
    return { x: x(p.start), w: Math.max(2, x(p.end) - x(p.start) - 1), y: a, h: Math.max(2, b - a), fine: Math.abs(off) <= CLOSE }
  }),
)
const jump = (e: MouseEvent) => emit('seek', (e.offsetX / Math.max(1, size.value.w)) * props.duration)
</script>

<template>
  <div ref="el" class="bars" @click="jump">
    <svg v-if="size.w > 0" role="img" aria-label="Each line you sing: above the middle is louder than the original, below is quieter." :width="size.w" :height="size.h">
      <rect :y="y(CLOSE)" :width="size.w" :height="y(-CLOSE) - y(CLOSE)" fill="var(--match)" fill-opacity="0.2" />
      <rect v-for="(b, i) in bars" :key="i" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :fill="b.fine ? 'var(--match)' : 'var(--off)'" />
      <path :d="`M${x(time)} 0V${size.h}`" stroke="var(--bone)" stroke-width="1.5" />
      <text x="8" y="18">Too loud</text>
      <text x="8" :y="size.h - 8">Too quiet</text>
    </svg>
  </div>
</template>

<style scoped>
.bars {
  position: relative;
  min-width: 0;
  border-radius: 10px;
  overflow: hidden;
  background: var(--screen);
  box-shadow: 0 0 0 5px var(--ink);
  cursor: pointer;
}
svg {
  position: absolute;
  inset: 0;
  display: block;
}
text {
  fill: #a9b5af;
  font-size: 14px;
}
</style>
