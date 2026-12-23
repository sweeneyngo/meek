<script setup lang="ts">
import { computed, ref } from 'vue'
import { type Scale, clamp, place, valueAt } from '../knobs'
import { onDial } from '../pictures'

const props = defineProps<{ name: string; text: string; value: number; scale: Scale; goal: number | null; matched: boolean; small?: boolean }>()
const emit = defineEmits<{ turn: [value: number]; snap: [] }>()

/** Pixels of dragging from one end to the other. */
const TRAVEL = 190
const STEPS = 200
const MIDDLE = 78

const input = ref<HTMLInputElement | null>(null)
const at = computed(() => place(props.scale, props.value))
const spot = (p: number, radius: number) => onDial(p, radius, MIDDLE).map((v) => v.toFixed(1)).join(' ')
const TICKS = Array.from({ length: 11 }, (_, i) => `M${spot(i / 10, 55)}L${spot(i / 10, 62)}`).join('')
const pointer = computed(() => `M${spot(at.value, 14)}L${spot(at.value, 33)}`)
const mark = computed(() => {
  if (props.goal === null) return ''
  const goal = place(props.scale, props.goal)
  return `M${spot(goal, 63)}L${spot(goal - 7 / 270, 76)}L${spot(goal + 7 / 270, 76)}Z`
})

let held: { x: number; y: number; at: number } | null = null

function grab(e: PointerEvent) {
  if (e.button !== 0) return
  e.preventDefault()
  input.value?.focus({ preventScroll: true })
  if (e.currentTarget instanceof Element) e.currentTarget.setPointerCapture(e.pointerId)
  held = { x: e.clientX, y: e.clientY, at: at.value }
}

function drag(e: PointerEvent) {
  if (!held) return
  const moved = (held.y - e.clientY + (e.clientX - held.x) * 0.35) / TRAVEL
  if (moved === 0) return
  held = { x: e.clientX, y: e.clientY, at: clamp(held.at + moved * (e.shiftKey ? 0.2 : 1), 0, 1) }
  emit('turn', valueAt(props.scale, held.at))
}

function typed() {
  emit('turn', valueAt(props.scale, Number(input.value?.value) / STEPS))
}
</script>

<template>
  <label
    class="knob"
    :class="{ small }"
    @pointerdown="grab"
    @pointermove="drag"
    @pointerup="held = null"
    @pointercancel="held = null"
    @click.prevent
    @dblclick="emit('snap')"
  >
    <svg aria-hidden="true" viewBox="0 0 156 144">
      <path :d="TICKS" stroke="currentColor" stroke-width="3" />
      <circle cx="78" cy="78" r="50" fill="#15171A" />
      <circle cx="78" cy="78" r="37" fill="#2C3034" />
      <path :d="pointer" stroke="#F2F0E8" stroke-width="6" stroke-linecap="round" />
      <path v-if="mark" :d="mark" :fill="matched ? '#6BE58A' : '#FFC84A'" stroke="#15171A" stroke-width="2" />
    </svg>
    <strong>{{ text }}</strong>
    <span>{{ name }}</span>
    <input ref="input" type="range" min="0" :max="STEPS" :value="Math.round(at * STEPS)" :aria-label="name" :aria-valuetext="text" @input="typed" />
  </label>
</template>

<style scoped>
.knob {
  position: relative;
  width: var(--knob, 132px);
  display: flex;
  flex-direction: column;
  align-items: center;
  border-radius: 12px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.knob:active {
  cursor: grabbing;
}
.small {
  width: calc(var(--knob, 132px) * 0.66);
}
svg {
  width: 100%;
  display: block;
}
strong {
  font: 700 28px/1.1 var(--title);
  white-space: nowrap;
}
.small strong {
  font-size: 21px;
}
span {
  font-weight: 600;
  white-space: nowrap;
}
.small span {
  font-size: 15px;
}
input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
