<script lang="ts">
import { type Edge, type Row, drawnFrom } from '../layouts'
import type { Part } from './part'

const WORKS = 'layout chain; block | against the original, close up; song'

export const part: Part = {
  about: 'Rows of columns of panes, with an edge between each two that can be dragged.',
  start: WORKS,
  read(rest) {
    const rows = drawnFrom(rest)
    return rows ? { rows } : WORKS
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { type Press, drag } from './drag'
import Pane from './Pane.vue'

/** `isColumn` is for a narrow screen: each pane is as high as it needs to be, and there is nothing to drag. */
defineProps<{ rows: readonly Row[]; isColumn?: boolean }>()
/** `at` is how much of the two panes beside an edge the first one gets, from 0 to 1. */
const emit = defineEmits<{ pull: [edge: Edge, at: number] }>()

/** What stays of a pane that is pushed aside, in pixels, and how far a key moves an edge. */
const LEAST = { across: 180, down: 84 }
const STEP = 24
const KEYS: Record<keyof typeof LEAST, Partial<Record<string, number>>> = { across: { ArrowLeft: -STEP, ArrowRight: STEP }, down: { ArrowUp: -STEP, ArrowDown: STEP } }
const wayOf = ({ pane }: Edge) => (pane === undefined ? 'across' : 'down')

/** The sizes of the two beside an edge as it is taken hold of. What it answers with moves the edge that far from there. */
function holdOf(edge: Edge, target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return null
  const way = wayOf(edge)
  const [first = 0, second = 0] = [target.previousElementSibling, target.nextElementSibling].map((one) => one?.getBoundingClientRect()[way === 'across' ? 'width' : 'height'])
  const both = Math.max(1, first + second)
  const least = Math.min(LEAST[way], both / 2)
  return (by: number) => emit('pull', edge, Math.min(both - least, Math.max(least, first + by)) / both)
}
function grab(edge: Edge, press: Press) {
  const move = holdOf(edge, press.currentTarget)
  if (move) drag(press, { move: ({ x, y }) => move(wayOf(edge) === 'across' ? x : y), cancel: () => move(0) })
}
function step(edge: Edge, e: KeyboardEvent) {
  const by = KEYS[wayOf(edge)][e.key]
  if (by === undefined) return
  // The arrows are for the song everywhere else.
  e.preventDefault()
  e.stopPropagation()
  holdOf(edge, e.currentTarget)?.(by)
}

type Shared = { share: number }
/** How much of the two beside an edge the first one has, in percent. */
const partOf = (first: Shared, second: Shared | undefined) => Math.round((100 * first.share) / (first.share + (second?.share ?? 0)))
</script>

<template>
  <div class="layout" :class="{ column: isColumn }">
    <div v-for="(row, i) in rows" :key="i" class="row" :style="{ flex: row.height && !isColumn ? `0 0 ${row.height}` : '1 1 0' }">
      <template v-for="(column, j) in row.columns" :key="j">
        <div class="panes" :style="{ flex: `${column.share} 1 0` }">
          <template v-for="(pane, k) in column.panes" :key="k">
            <div class="place" :style="{ flex: `${pane.share} 1 0` }">
              <slot :pane="pane.name"><Pane :title="pane.name" /></slot>
            </div>
            <div
              v-if="!isColumn && k < column.panes.length - 1"
              class="edge down"
              role="separator"
              tabindex="0"
              aria-orientation="horizontal"
              :aria-label="`edge under ${pane.name}`"
              :aria-valuenow="partOf(pane, column.panes[k + 1])"
              @pointerdown="grab({ row: i, column: j, pane: k }, $event)"
              @keydown="step({ row: i, column: j, pane: k }, $event)"
            />
          </template>
        </div>
        <div
          v-if="!isColumn && j < row.columns.length - 1"
          class="edge across"
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="`edge right of ${column.panes.map(({ name }) => name).join(' and ')}`"
          :aria-valuenow="partOf(column, row.columns[j + 1])"
          @pointerdown="grab({ row: i, column: j }, $event)"
          @keydown="step({ row: i, column: j }, $event)"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.layout {
  flex: 1;
  min-width: 0;
  min-height: 420px;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
}
.row,
.panes,
.place {
  min-width: 0;
  min-height: 0;
  display: flex;
}
.panes,
.place {
  flex-direction: column;
}
.place > :deep(*) {
  flex: 1;
  min-height: 0;
}
.column {
  min-height: 0;
}
.column .row,
.column .panes,
.column .place {
  flex: none !important;
}
.column .row,
.column .panes {
  display: block;
}
/* Lower than this, only its title would be left, and narrower its text would stand over the next pane. */
.layout:not(.column) .panes {
  min-width: 180px;
}
.layout:not(.column) .place {
  min-height: 84px;
}
/* It is the gap between two panes, and all of that can be taken. */
.edge {
  position: relative;
  flex: 0 0 var(--space-8);
  touch-action: none;
  /* It can stand between two pixels, and a browser scrolls by whole ones. */
  scroll-margin: var(--space-8);
}
.across {
  cursor: col-resize;
}
.down {
  cursor: row-resize;
}
.edge:hover::before,
.edge:active::before {
  content: '';
  position: absolute;
  inset: 2px;
  background: var(--ink);
}
.edge:focus-visible {
  outline-offset: -2px;
  background: var(--ink);
}
@media (pointer: coarse) {
  .edge::after {
    content: '';
    position: absolute;
    inset: -12px;
  }
}
</style>
