<script lang="ts">
import { PAINTS } from './paints'
import { type Part, readChoices } from './part'
import type { Paint } from './screen'

/** A number at its place from 0 to 1: across for the ones along the bottom, up for the ones on the right. */
export type PlotMark = { at: number; label: string }
/** A numbered square to drag, at `x` across and `y` up, from 0 to 1. `tip` is its numbers, for under a finger. */
export type PlotPoint = { n: number; x: number; y: number; label: string; tip: string; isChosen: boolean }
/** A flag to drag along one way: `at` is how high it stands, or how far across. */
export type PlotFlag = { name: string; at: number; text: string; label: string }

export type PlotProps = {
  paint: Paint
  label: string
  /** Numbers along the bottom. */
  axis?: readonly PlotMark[] | undefined
  /** Numbers up the right side. */
  scale?: readonly PlotMark[] | undefined
  /** Where the song is, for a picture of time. From 0 to 1 it is in it, and a press goes there. */
  head?: number | undefined
  /** What the white line is. */
  ink?: string | undefined
  points?: readonly PlotPoint[] | undefined
  /** Flags on the left edge that go up and down, such as a threshold. */
  levels?: readonly PlotFlag[] | undefined
  /** Flags on a line that go left and right, such as a decay. */
  times?: readonly PlotFlag[] | undefined
}

export const part: Part = {
  about: 'The big picture on a screen, with what its colors mean, a few numbers along the bottom, and where the song is.',
  start: 'plot words: 0:08, 0:12, 0:16, 0:20',
  read(rest) {
    const read = readChoices(rest)
    const drawn = PAINTS.get(read?.label ?? rest)
    if (!drawn) return 'plot words: 0:08, 0:12, 0:16, 0:20'
    const names = read?.items.map(({ name }) => name) ?? []
    return { ...drawn, axis: names.map((label, i) => ({ at: i / names.length, label })), head: 0.4 }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import Picture from './Picture.vue'
import { drag } from './drag'
import { seeking } from './seek'

const props = defineProps<PlotProps>()
/** `dx` and `dy` are how far something has come since its grab, as parts of the picture, right and up. */
const emit = defineEmits<{
  /** Where to go, and whether that is a new press or a drag that goes on. */
  seek: [at: number, isNew: boolean]
  pick: [name: string]
  grab: [name: string]
  move: [name: string, dx: number, dy: number]
  cancel: [name: string]
  /** Arrows: one step right or up, five with the page keys. */
  step: [name: string, right: number, up: number]
  wheel: [name: string, by: number]
  drop: [name: string]
  /** A double-click on an empty spot. */
  add: [x: number, y: number]
}>()
const time = seeking((at, isNew) => emit('seek', at, isNew))
const box = ref<HTMLElement | null>(null)

/** The point or flag a finger lies on: it covers it, so the legend shows its numbers. */
const covered = ref<string | null>(null)
const tip = computed(() => {
  const name = covered.value
  if (name === null) return undefined
  return props.points?.find(({ n }) => String(n) === name)?.tip ?? [...(props.levels ?? []), ...(props.times ?? [])].find((flag) => flag.name === name)?.text
})
/** The legend steps aside when a flag is up where it stands. */
const aside = computed(() => props.levels?.some(({ at }) => at > 0.8) ?? false)

function grab(name: string, e: PointerEvent) {
  const held = drag(e, {
    move: ({ x, y }) => {
      const size = box.value?.getBoundingClientRect()
      if (size) emit('move', name, x / Math.max(1, size.width), -y / Math.max(1, size.height))
    },
    cancel: () => emit('cancel', name),
    end: () => (covered.value = null),
  })
  if (!held) return
  if (e.pointerType === 'touch') covered.value = name
  if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
  emit('pick', name)
  emit('grab', name)
}

const ARROWS: Partial<Record<string, [number, number]>> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], PageUp: [0, 5], PageDown: [0, -5] }

function press(name: string, e: KeyboardEvent) {
  const by = ARROWS[e.key]
  const isDrop = e.key === 'Delete' || e.key === 'Backspace'
  if (e.metaKey || e.ctrlKey || e.altKey || (!by && !isDrop)) return
  e.preventDefault()
  // The page's own arrows go through the song.
  e.stopPropagation()
  if (by) emit('step', name, ...by)
  else emit('drop', name)
}

function add(e: MouseEvent) {
  const on = e.target
  if (!box.value || (on !== box.value && !(on instanceof HTMLCanvasElement))) return
  const { left, bottom, width, height } = box.value.getBoundingClientRect()
  emit('add', (e.clientX - left) / Math.max(1, width), (bottom - e.clientY) / Math.max(1, height))
}

const share = (at: number) => `${100 * Math.min(1, Math.max(0, at))}%`
const dragged = (flag: PlotFlag) => ({
  role: 'slider',
  tabindex: 0,
  'aria-label': flag.label,
  'aria-valuemin': 0,
  'aria-valuemax': 100,
  'aria-valuenow': Math.round(100 * Math.min(1, Math.max(0, flag.at))),
  'aria-valuetext': flag.text,
})
</script>

<template>
  <div ref="box" class="plot" :class="{ timed: head !== undefined }" v-on="head === undefined ? {} : time" @dblclick="add">
    <Picture :paint="paint" :label="label" />
    <div class="key" :class="{ aside }">
      <span v-if="tip !== undefined">{{ tip }}</span>
      <template v-else><span class="original">original</span> <span class="you">you</span> <span v-if="ink">{{ ink }}</span></template>
    </div>
    <span v-for="{ at, label: name } in axis" :key="at" class="axis" :style="{ left: share(at) }">{{ name }}</span>
    <span v-for="{ at, label: name } in scale" :key="at" class="mark" :style="{ bottom: share(at) }">{{ name }}</span>
    <span v-if="head !== undefined && head >= 0 && head <= 1" class="head" aria-hidden="true" :style="{ left: share(head) }" />
    <button
      v-for="point in points"
      :key="point.n"
      type="button"
      class="point"
      :class="{ chosen: point.isChosen }"
      :style="{ '--x': share(point.x), '--y': share(point.y) }"
      :aria-label="point.label"
      @pointerdown="grab(String(point.n), $event)"
      @keydown="press(String(point.n), $event)"
      @focus="emit('pick', String(point.n))"
      @wheel.prevent="emit('wheel', String(point.n), -Math.sign($event.deltaY))"
    >
      <span>{{ point.n }}</span>
    </button>
    <div
      v-for="flag in levels"
      :key="flag.name"
      v-bind="dragged(flag)"
      class="level"
      aria-orientation="vertical"
      :style="{ '--y': share(flag.at) }"
      @pointerdown="grab(flag.name, $event)"
      @keydown="press(flag.name, $event)"
    >
      <span>{{ flag.text }}</span>
    </div>
    <div
      v-for="flag in times"
      :key="flag.name"
      v-bind="dragged(flag)"
      class="time"
      :class="{ back: flag.at > 0.6 }"
      :style="{ '--x': share(flag.at) }"
      @pointerdown="grab(flag.name, $event)"
      @keydown="press(flag.name, $event)"
    >
      <span>{{ flag.label }} {{ flag.text }}</span>
    </div>
  </div>
</template>

<style scoped>
.plot {
  container-type: inline-size;
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 160px;
  touch-action: none;
  --hit: var(--control);
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.timed {
  cursor: text;
}
canvas {
  position: absolute;
  height: 100%;
}
.key,
.axis,
.mark {
  position: absolute;
  padding: 0 var(--space-6);
  background: var(--bg);
  white-space: nowrap;
  pointer-events: none;
}
.key {
  top: var(--space-6);
  left: var(--space-6);
}
.original {
  color: var(--original);
}
.you {
  color: var(--you);
}
.aside {
  left: calc(10ch + var(--space-16));
}
.axis {
  bottom: 0;
}
.mark {
  right: 0;
  translate: 0 50%;
}
.axis,
.mark {
  color: var(--dim);
}
/* Every other time is enough where they would run into each other. */
@container (max-width: 380px) {
  :nth-child(even of .axis) {
    display: none;
  }
}
.head {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ink);
  pointer-events: none;
}
/* What is dragged stays inside the picture, also at the end of its range. */
.point,
.level {
  position: absolute;
  height: var(--hit);
  bottom: clamp(0px, calc(var(--y) - var(--hit) / 2), calc(100% - var(--hit)));
  touch-action: none;
}
.point {
  left: clamp(0px, calc(var(--x) - var(--hit) / 2), calc(100% - var(--hit)));
  width: var(--hit);
  display: grid;
  place-items: center;
  cursor: grab;
}
.point span {
  width: 22px;
  height: 22px;
  border: var(--edge) solid var(--ink);
  background: var(--bg);
  color: var(--ink);
  line-height: 18px;
}
.chosen {
  z-index: 1;
}
.chosen span {
  background: var(--ink);
  color: var(--bg);
}
.level {
  left: 0;
  display: flex;
  align-items: center;
  cursor: ns-resize;
  white-space: nowrap;
}
.level span,
.time span {
  padding: var(--space-4) var(--space-8);
  background: var(--ink);
  color: var(--bg);
  white-space: nowrap;
}
.time {
  position: absolute;
  top: min(34px, calc(100% - var(--hit)));
  bottom: 0;
  left: var(--x);
  display: flex;
  align-items: flex-start;
  border-left: var(--edge) solid var(--ink);
  cursor: ew-resize;
  touch-action: none;
}
/* Near the right edge its words stand before the line. */
.time.back {
  left: auto;
  right: calc(100% - var(--x));
  border-left: 0;
  border-right: var(--edge) solid var(--ink);
}
@media (pointer: coarse) {
  .plot {
    --hit: 44px;
  }
}
</style>
