<script setup lang="ts">
import { computed, ref } from 'vue'
import { clock } from '../format'
import { clamp } from '../knobs'
import { loud, peaks } from '../pictures'
import { useSize } from '../size'
import type { Sound } from '../sound'
import type { Song } from '../types'

const props = defineProps<{ song: Song; sound: Sound; original: Float32Array; yours: Float32Array; matched: boolean }>()
const { time, loop } = props.sound

const BAR = 4
const RANGE = 34
const el = ref<HTMLElement | null>(null)
const size = useSize(el)
const zero = computed(() => loud(props.original) + 6)
const x = (t: number) => (t / props.song.duration) * size.value.w

/** One bar per few pixels: the original's voice grows up from the middle, yours down. */
function bars(curve: Float32Array, way: 1 | -1): string {
  const half = size.value.h / 2 - 2
  return peaks(curve, Math.max(1, Math.floor(size.value.w / BAR)))
    .map((v, i) => `M${i * BAR + 1.5} ${half + 2 - way}v${(-way * Math.max(1, clamp(1 - (zero.value - v) / RANGE, 0, 1) * half)).toFixed(1)}`)
    .join('')
}

const up = computed(() => (size.value.w > 0 ? bars(props.original, 1) : ''))
const down = computed(() => (size.value.w > 0 ? bars(props.yours, -1) : ''))
const sections = computed(() => props.song.sections.map(([from, to, name]) => ({ from, to, name, on: loop.value?.[0] === from })))

let sliding = false
const jump = (e: PointerEvent) => {
  const box = el.value?.getBoundingClientRect()
  if (box) props.sound.seek(((e.clientX - box.left) / box.width) * props.song.duration)
}

function grab(e: PointerEvent) {
  if (e.button !== 0) return
  sliding = true
  el.value?.setPointerCapture(e.pointerId)
  jump(e)
}
</script>

<template>
  <section class="strip" aria-label="Song">
    <div v-if="sections.length > 1" class="sections" role="group" aria-label="Repeat a part">
      <button
        v-for="s in sections"
        :key="s.from"
        type="button"
        :aria-pressed="s.on"
        :aria-label="`Repeat ${s.name}, ${clock(s.from)} to ${clock(s.to)}`"
        :style="{ left: `${(100 * s.from) / song.duration}%`, width: `${(100 * (s.to - s.from)) / song.duration}%` }"
        @click="sound.repeat(s.on ? null : [s.from, s.to])"
      >
        {{ s.name }}
      </button>
    </div>
    <div ref="el" class="wave" @pointerdown="grab" @pointermove="sliding && jump($event)" @pointerup="sliding = false" @pointercancel="sliding = false">
      <svg v-if="size.w > 0" role="img" aria-label="Both voices through the song: the original above, yours below" :width="size.w" :height="size.h">
        <rect v-if="loop" :x="x(loop[0])" :width="x(loop[1] - loop[0])" :height="size.h" fill="var(--bone)" fill-opacity="0.14" />
        <path :d="up" stroke="var(--original)" stroke-width="2.6" />
        <path :d="down" :stroke="matched ? 'var(--match)' : 'var(--off)'" stroke-width="2.6" />
        <path :d="`M${x(time)} 0V${size.h}`" stroke="#fff" stroke-width="2" />
      </svg>
      <span class="time">{{ clock(time) }}</span>
    </div>
  </section>
</template>

<style scoped>
.strip {
  border-radius: 10px;
  overflow: hidden;
  background: var(--ink);
}
.sections {
  position: relative;
  height: 26px;
}
.sections button {
  position: absolute;
  top: 0;
  bottom: 0;
  min-width: 0;
  padding: 0 7px;
  overflow: hidden;
  border: 0;
  border-left: 2px solid var(--ink);
  background: #343a3e;
  color: var(--bone);
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
  text-align: left;
  white-space: nowrap;
}
.sections button[aria-pressed='true'] {
  background: var(--bone);
  color: var(--ink);
}
.sections button:focus-visible {
  outline-offset: -3px;
  box-shadow: none;
}
.wave {
  position: relative;
  height: 58px;
  cursor: text;
  touch-action: pan-y;
}
svg {
  position: absolute;
  inset: 0;
  display: block;
}
.time {
  position: absolute;
  right: 8px;
  bottom: 5px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--ink);
  color: var(--bone);
  font-size: 15px;
  font-weight: 600;
  pointer-events: none;
}
</style>
