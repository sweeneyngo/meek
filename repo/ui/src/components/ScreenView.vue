<script setup lang="ts">
import { ref } from 'vue'
import { useSize } from '../size'

defineProps<{ label: string }>()
const emit = defineEmits<{ grab: [x: number, y: number]; drag: [dx: number, dy: number] }>()

const el = ref<HTMLElement | null>(null)
const size = useSize(el)
let held: { x: number; y: number } | null = null

function grab(e: PointerEvent) {
  if (e.button !== 0 || !el.value) return
  e.preventDefault()
  el.value.setPointerCapture(e.pointerId)
  held = { x: e.clientX, y: e.clientY }
  const box = el.value.getBoundingClientRect()
  emit('grab', e.clientX - box.left, e.clientY - box.top)
}

function drag(e: PointerEvent) {
  if (!held) return
  const fine = e.shiftKey ? 0.2 : 1
  emit('drag', (e.clientX - held.x) * fine, (e.clientY - held.y) * fine)
  held = { x: e.clientX, y: e.clientY }
}
</script>

<template>
  <div ref="el" class="screen" @pointerdown="grab" @pointermove="drag" @pointerup="held = null" @pointercancel="held = null">
    <svg v-if="size.w > 0" role="img" :aria-label="label" :width="size.w" :height="size.h">
      <slot :w="size.w" :h="size.h" />
    </svg>
  </div>
</template>

<style scoped>
.screen {
  position: relative;
  min-width: 0;
  height: var(--screen-height, 230px);
  border-radius: 10px;
  overflow: hidden;
  background: var(--screen);
  box-shadow: 0 0 0 5px var(--ink);
  cursor: grab;
  touch-action: none;
}
.screen:active {
  cursor: grabbing;
}
svg {
  position: absolute;
  inset: 0;
  display: block;
}
svg :deep(text) {
  fill: #a9b5af;
  font-size: 14px;
}
</style>
