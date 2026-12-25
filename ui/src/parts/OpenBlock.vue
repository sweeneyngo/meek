<script lang="ts">
import { computed, reactive } from 'vue'
import type { Unit } from '../types'
import { drawnBlock } from './drawnRack'
import type { EditorProps } from './Editor.vue'
import type { Part } from './part'

const UNITS: Partial<Record<string, Unit>> = { eq: 'eq', comp: 'comp', verb: 'room', echo: 'delay', fader: 'level' }

export const part: Part = {
  about: 'A block, open on a phone: its picture, the knob in hand, and all its knobs. Nothing in it scrolls.',
  start: 'row\n  openblock comp\n  openblock verb',
  read(rest) {
    const unit = UNITS[rest]
    if (!unit) return 'openblock comp'
    const block = drawnBlock(unit)
    const from = <K extends keyof EditorProps>(key: K) => computed(() => block.value[key])
    /** A kind picked here has no line to be written to, so a band offers only its own. */
    const bands = computed(() => block.value.bands?.map((band) => ({ ...band, items: [band.modelValue] })))
    return reactive({ plot: from('plot'), info: from('info'), styles: from('styles'), knobs: from('knobs'), bands, dials: from('dials'), adds: from('adds') })
  },
}

/* Heights: the least of a picture, a row to press, a knob with its name and number, and a line below that. */
const PICTURE = 64
const THUMB = 44
const KNOB = 90
const LINE = 17
const GAP = 6
/** The narrowest a knob gets, in digits. */
const DIGITS = 11

type Room = { w: number; h: number; digits: number; lies: boolean }
/** What there is to fit: the rows above the knobs, and the knobs. */
type Fits = { rows: number; hasBands: boolean; knobs: number; hasTargets: boolean }

const between = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** The picture at its lowest, and this many rows below it. */
const under = (count: number) => PICTURE + count * (THUMB + GAP)

/**
 * How an open block uses its room. `across` is how many knobs stand side by side, `each` how many there is room for at
 * once, and `isTight` says that the two rows of an EQ have to be one.
 */
function fit({ h, digits, lies }: Room, { rows, hasBands, knobs, hasTargets }: Fits) {
  const cell = KNOB + (hasTargets ? LINE : 0)
  const across = between(Math.floor(digits / DIGITS), 2, Math.max(2, knobs))
  const isTight = hasBands && !lies && h < under(3) + cell
  function eachWith(above: number) {
    const left = h + GAP - (lies ? Number(hasBands) * (THUMB + GAP) : under(above))
    return across * between(Math.floor(left / (cell + GAP)), 1, 9)
  }
  // The knob in hand has a row of its own. `more` needs one too, where there is none yet.
  const own = 1 + rows - Number(isTight)
  const each = eachWith(own)
  return { cell, across, isTight, each: each < knobs && rows === 0 ? eachWith(2) : each }
}
</script>

<script setup lang="ts">
import { h, ref } from 'vue'
import { useSize } from '../size'
import Button from './Button.vue'
import InHand from './InHand.vue'
import Knob, { isFar } from './Knob.vue'
import Plot from './Plot.vue'
import Select from './Select.vue'
import Words from './Words.vue'

const props = defineProps<EditorProps>()

const [box, grid, ruler] = [ref<HTMLElement | null>(null), ref<HTMLElement | null>(null), ref<HTMLElement | null>(null)]
const [room, across, hundred] = [useSize(box), useSize(grid), useSize(ruler)]
/** Lying down, the knobs stand beside the picture. */
const lies = computed(() => room.value.w >= 520 && room.value.w > 1.5 * room.value.h)

const band = computed(() => props.bands?.find(({ isChosen }) => isChosen) ?? props.bands?.[0])
const all = computed(() => (props.bands ? props.dials : props.knobs) ?? [])
const fits = computed(() => {
  const digits = (100 * across.value.w) / Math.max(1, hundred.value.w)
  const rows = props.bands ? 2 : Number(props.styles !== undefined)
  return fit({ ...room.value, digits, lies: lies.value }, { rows, hasBands: props.bands !== undefined, knobs: all.value.length, hasTargets: all.value.some(({ targetText }) => targetText) })
})

/** Knobs without room are on the next page, behind `more`. */
const page = ref(0)
const first = computed(() => (page.value * fits.value.each < all.value.length ? page.value * fits.value.each : 0))
const shown = computed(() => all.value.slice(first.value, first.value + fits.value.each))
const hasMore = computed(() => all.value.length > fits.value.each)
const isLast = computed(() => first.value + fits.value.each >= all.value.length)

const held = ref<string | null>(null)
/** A flag on the picture may move a knob that is behind `more`. Nobody has touched one yet: the first that meek would move. */
const hand = computed(() => all.value.find(({ key }) => key === held.value) ?? shown.value.find(isFar) ?? shown.value[0])

function turnPage() {
  held.value = null
  page.value = isLast.value ? 0 : page.value + 1
}
function step(by: 1 | -1) {
  held.value = hand.value?.key ?? null
  hand.value?.onStep(by)
}
/** What was taken stays in hand, or the next knob would slide under the thumb. */
function take() {
  held.value = hand.value?.key ?? null
  hand.value?.onTake()
}

/** What meek would add first, then a band of your own, whose kind can be picked once it is there. A cut starts elsewhere, so both have a button. */
const adds = computed(() => {
  const given = props.adds ?? []
  const meek = given.filter(({ name }) => name.startsWith('→'))
  const [own] = given.filter(({ name }) => name.startsWith('+'))
  return [...meek, ...(own ? [{ ...own, name: '+ band' }] : []), ...given.filter(({ name }) => /^\+ .* cut$/.test(name))]
})
const numbers = computed(() => (props.bands ?? []).map(({ n }) => String(n)))
/** What the chosen band is, and a way to be rid of it. Where that stands depends on the room. */
function OfBand() {
  const one = band.value
  if (!one) return null
  return [
    h(Select, { label: `Kind of band ${one.n}`, items: one.items, modelValue: one.modelValue, 'onUpdate:modelValue': (kind: string | undefined) => kind !== undefined && one['onUpdate:modelValue'](kind) }),
    one.kindTarget === undefined ? null : h(Button, { class: 'meek', kind: 'bare', text: `→ ${one.kindTarget}`, onClick: () => one.onTake('kind') }),
    one.onDrop ? h(Button, { class: 'end', kind: 'bare', text: 'remove', 'aria-label': `Remove band ${one.n}`, onClick: () => one.onDrop?.() }) : null,
  ]
}
const pickBand = (n: string) => props.bands?.find((one) => String(one.n) === n)?.onPick()
</script>

<template>
  <div ref="box" class="open-block" :class="{ lies }">
    <div class="top">
      <Plot v-bind="plot" @pick="(name) => bands || (held = name)" />
      <div v-if="styles || bands || hasMore" class="row">
        <Words v-if="styles" v-bind="styles" />
        <template v-if="bands">
          <Words class="quiet" label="band" :items="numbers" :model-value="String(band?.n)" @update:model-value="pickBand" />
          <Button v-for="add in adds" :key="add.key" :class="{ meek: add.name.startsWith('→') }" kind="bare" :text="add.name" @click="add.onPick()" />
        </template>
        <OfBand v-if="fits.isTight" />
        <Button v-if="hasMore" class="end" kind="bare" :text="isLast ? 'back' : 'more'" @click="turnPage" />
      </div>
      <div v-if="bands && !fits.isTight && !lies" class="row"><OfBand /></div>
      <InHand v-if="hand" :label="hand.label" :text="hand.text" :target-text="isFar(hand) ? hand.targetText : undefined" @step="step" @take="take" @type="hand.onType?.()" />
    </div>
    <div class="knobs">
      <div v-if="bands && lies" class="row"><OfBand /></div>
      <div ref="grid" class="dials" :style="{ gridTemplateColumns: `repeat(${fits.across}, minmax(0, 1fr))`, gridAutoRows: `${fits.cell}px` }">
        <Knob v-for="{ key, onStep, ...knob } in shown" :key="key" v-bind="knob" :class="{ held: key === hand?.key }" :name="info.name" is-thumb :is-scrolling="false" @hold="held = key" />
      </div>
    </div>
    <!-- A hundred digits of the typeface, to measure by. -->
    <i ref="ruler" class="ruler" aria-hidden="true" />
  </div>
</template>

<style scoped>
.open-block {
  position: relative;
  min-width: 0;
  height: 480px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
/* The picture takes whatever the rest leaves. */
.top {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.top > :deep(.plot) {
  flex: 1 1 64px;
  min-height: 64px;
  container-type: size;
}
/* The last word of the legend wraps below the first ones when it has no room, which is out of sight. */
.top :deep(.key) {
  max-width: calc(100% - 9ch);
  height: var(--text-line);
  display: flex;
  flex-wrap: wrap;
  overflow: hidden;
  padding: 0;
  background: none;
}
.top :deep(.key.aside) {
  max-width: calc(100% - 19ch - var(--space-16));
}
.top :deep(.key span) {
  padding: 0 0.5ch;
  background: var(--bg);
}
/* Too low for its numbers up the side, which would run into each other. */
@container (max-height: 100px) {
  .top :deep(.mark) {
    display: none;
  }
}
/* What has no room in it can be pushed sideways. */
.row {
  flex: none;
  height: 44px;
  display: flex;
  align-items: center;
  gap: var(--space-8);
  overflow-x: auto;
  scrollbar-width: none;
  overscroll-behavior: contain;
}
.row > :deep(*) {
  flex: none;
}
.row :deep(.words) {
  flex-wrap: nowrap;
}
/* The numbers say by themselves that they are the bands. A screen reader still hears it. */
.quiet :deep(.label) {
  display: none;
}
.row :deep(button) {
  min-width: 44px;
  min-height: 44px;
}
.row :deep(select) {
  height: 44px;
}
.row :deep(.arrow) {
  top: 12px;
}
.row :deep(.meek) {
  color: var(--original);
}
.row :deep(.end) {
  margin-left: auto;
}
.row :deep(:focus-visible) {
  outline-offset: -2px;
}
.knobs {
  flex: none;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dials {
  min-width: 0;
  display: grid;
  row-gap: 6px;
}
.dials > :deep(.knob) {
  min-width: 0;
  max-width: none;
  line-height: 17px;
  outline: var(--edge) solid transparent;
  outline-offset: 0;
}
.dials > :deep(.held) {
  outline-color: var(--ink);
}
.dials :deep(:is(.value, .target)) {
  min-height: 17px;
  padding: 0;
}
.lies {
  flex-direction: row;
  gap: var(--space-12);
}
.lies > :is(.top, .knobs) {
  flex: 1 1 0;
}
.lies > .knobs {
  justify-content: center;
}
.ruler {
  position: absolute;
  right: 100%;
  width: 100ch;
  visibility: hidden;
}
</style>
