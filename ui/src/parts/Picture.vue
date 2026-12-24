<script lang="ts">
import { PAINTS } from './paints'
import type { Part } from './part'

export const part: Part = {
  about: 'A drawing made of square dots, for every curve, meter and waveform. You are filled, the original is a line.',
  start: 'picture tone\nrow\n  picture words\n  picture time',
  read: (rest) => PAINTS.get(rest) ?? 'picture tone',
  isWide: true,
}
</script>

<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { useSize } from '../size'
import { useLook } from './look'
import { type Paint, Screen } from './screen'

const props = defineProps<{ paint: Paint; label: string }>()
const el = ref<HTMLCanvasElement | null>(null)
const size = useSize(el)
const look = useLook()

watchEffect(
  () => {
    const { colors, dither, dots } = look.value
    const [w, h] = [Math.round(size.value.w / dots), Math.round(size.value.h / dots)]
    if (!el.value || w < 1 || h < 1) return
    const screen = new Screen(w, h, colors, dither)
    props.paint(screen)
    el.value.width = w
    el.value.height = h
    el.value.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(screen.dots.buffer), w, h), 0, 0)
  },
  { flush: 'post' },
)
</script>

<template>
  <canvas ref="el" role="img" :aria-label="label" />
</template>

<style scoped>
canvas {
  display: block;
  width: 100%;
  min-width: 0;
  height: 112px;
  image-rendering: pixelated;
}
</style>
