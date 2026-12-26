<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'

/** One of a band's numbers: where it stands from 0 to 1, and where meek would put it, if that is somewhere else. */
export type BandNumber = { at: number; text: string; target?: string | undefined }
export type BandWhat = 'freq' | 'q' | 'gain'

export type BandProps = {
  n: number
  /** Its kind. */
  modelValue: string
  /** Every kind it can be. */
  items: readonly string[]
  freq: BandNumber
  /** Its width. Only a bell has one to set. */
  q: BandNumber | null
  /** A cut has none. */
  gain: BandNumber | null
  isChosen?: boolean | undefined
  /** The kind meek would make it, if that is another one. */
  kindTarget?: string | undefined
  /** Without it, the band can't be removed. */
  onDrop?: (() => void) | undefined
}

/** `2 3.20 kHz 1.10 +2.0 dB: [bell], low shelf, high shelf`, with a `-` for what its kind doesn't have. */
const NUMBERS = /^(?<n>\d+) (?<freq>\S+ k?Hz) (?<q>\S+) (?<gain>\S+ dB|-)$/

const number = (text: string) => ({ at: 0.5, text })
const maybe = (text: string) => (text === '-' ? null : number(text))

function bandOf({ n = '', freq = '', q = '', gain = '' }: Record<string, string>, items: string[], modelValue: string) {
  return { n: Number(n), freq: number(freq), q: maybe(q), gain: maybe(gain), items, modelValue }
}

/** What a line says of a band, or nothing if it says too little. */
function drawn(rest: string) {
  const read = readChoices(rest)
  if (!read) return null
  const numbers = NUMBERS.exec(read.label)?.groups
  const chosen = read.items.find(({ isOn }) => isOn)
  if (!numbers || !chosen) return null
  return bandOf(numbers, read.items.map(({ name }) => name), chosen.name)
}

export const part: Part = {
  about: 'One band of an EQ: its number, its kind, then frequency, width and gain. Drag a number sideways.',
  start: 'row\n  band 1 420 Hz 1.00 -5.0 dB: [bell], low shelf, high shelf\n  band 2 9.00 kHz - +5.0 dB: bell, low shelf, [high shelf]\n  band 3 80 Hz - -: bell, [low cut], high cut',
  read: (rest) => drawn(rest) ?? 'band 1 420 Hz 1.00 -5.0 dB: [bell], low shelf',
  write: (rest, picked) => writeChoices(rest, picked),
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { drag } from './drag'

const props = defineProps<BandProps>()
const emit = defineEmits<{
  'update:modelValue': [kind: string]
  pick: []
  grab: [what: BandWhat]
  /** How far of its range a number has been dragged since its grab. */
  turn: [what: BandWhat, travel: number]
  cancel: [what: BandWhat]
  step: [what: BandWhat, by: number]
  take: [what: BandWhat | 'kind']
  type: [what: BandWhat]
}>()

const called = computed(() => `band ${props.n}`)
const numbers = computed(() =>
  (['freq', 'q', 'gain'] as const).map((what) => ({ what, name: { freq: 'frequency', q: 'q', gain: 'gain' }[what], value: props[what] })),
)

/** A press on a number that drags nothing types it. */
let hasMoved = false
const press = (what: BandWhat) => hasMoved || emit('type', what)

/** Sideways only, so that a page can still be scrolled with a thumb that starts on a number. */
function grab(what: BandWhat, e: PointerEvent) {
  let travel = 0
  hasMoved = false
  const held = drag(e, {
    move: ({ stepX, isAcross, isFine }) => {
      const isFirst = !hasMoved
      hasMoved = true
      if (e.pointerType === 'touch' && !isAcross) return
      // Taken hold of now, not at the press: meek may turn it under a hand that holds still.
      if (isFirst) emit('grab', what)
      travel += stepX / (isFine ? 1280 : 320)
      emit('turn', what, travel)
    },
    cancel: () => {
      if (travel !== 0) emit('cancel', what)
    },
  })
  if (!held) return
  if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
}

const STEPS: Partial<Record<string, number>> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }

function key(what: BandWhat, e: KeyboardEvent) {
  const by = STEPS[e.key]
  if (e.metaKey || e.ctrlKey || e.altKey || (by === undefined && e.key !== 'Enter')) return
  e.preventDefault()
  e.stopPropagation()
  if (by === undefined) emit('type', what)
  else emit('step', what, by)
}

/** The button with a target goes away once it is taken, so what it set gets the focus. */
function take(what: BandWhat | 'kind', { currentTarget }: Event) {
  emit('take', what)
  if (!(currentTarget instanceof HTMLElement)) return
  const around = what === 'kind' ? currentTarget.closest('.band') : currentTarget.parentElement
  around?.querySelector<HTMLElement>('select, [role="slider"]')?.focus({ preventScroll: true })
}

const kind = (e: Event) => {
  if (e.target instanceof HTMLSelectElement) emit('update:modelValue', e.target.value)
}
</script>

<template>
  <div class="band" :class="{ chosen: isChosen }" role="group" :aria-label="called" @pointerdown.capture="$event.isPrimary && emit('pick')" @focusin="emit('pick')">
    <div class="frame">
      <div class="bar">
        <span class="n">{{ n }}</span>
        <select v-if="items.length > 1" :value="modelValue" :aria-label="`Kind of ${called}`" @change="kind">
          <option v-for="item in items" :key="item" :value="item">{{ item }}</option>
        </select>
        <span v-else class="kind">{{ modelValue }}</span>
        <button v-if="onDrop" type="button" class="drop" :aria-label="`Remove ${called}`" @click="onDrop()">
          <svg viewBox="0 0 10 10" width="10" height="10" shape-rendering="crispEdges" aria-hidden="true">
            <path d="M0 0h2v2h2v2h2V2h2V0h2v2H8v2H6v2h2v2h2v2H8V8H6V6H4v2H2v2H0V8h2V6h2V4H2V2H0z" />
          </svg>
        </button>
      </div>
      <div class="body">
        <button v-if="kindTarget" type="button" class="target wide" :aria-label="`→ ${kindTarget}, take what meek would pick for ${called}`" @click="take('kind', $event)">→ {{ kindTarget }}</button>
        <div v-for="{ what, name, value } in numbers" :key="what" class="number" :class="what">
          <span
            v-if="value"
            class="value"
            role="slider"
            tabindex="0"
            :aria-label="`${called} ${name}`"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(100 * value.at)"
            :aria-valuetext="value.text"
            @pointerdown="grab(what, $event)"
            @keydown="key(what, $event)"
            @click="press(what)"
            >{{ value.text }}</span
          >
          <span v-else class="value none">-</span>
          <button v-if="value?.target" type="button" class="target" :aria-label="`→ ${value.target}, take what meek would pick for ${called} ${name}`" @click="take(what, $event)">→ {{ value.target }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.band {
  --cut: 13px;
  flex: 1 1 18ch;
  min-width: 18ch;
  max-width: 176px;
  display: flex;
  outline: var(--edge) solid transparent;
  outline-offset: 2px;
  white-space: nowrap;
}
.chosen {
  outline-color: var(--ink);
}
.frame {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 0 var(--edge) var(--edge);
  background: var(--bar);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%);
}
.bar {
  height: var(--title-bar);
  display: flex;
  align-items: center;
  color: var(--on-bar);
}
.n {
  padding: 0 0 2px 5px;
  font: var(--title-weight) var(--title-width) var(--title-size) / 20px var(--title-font);
}
select,
.kind {
  flex: 1;
  min-width: 0;
  height: var(--title-bar);
  padding-left: var(--space-4);
  line-height: 20px;
}
option {
  background: var(--bg);
  color: var(--ink);
}
.drop {
  width: 24px;
  height: var(--title-bar);
  display: grid;
  place-items: center;
}
svg {
  fill: currentColor;
}
.body {
  flex: 1;
  display: grid;
  grid-template-columns: auto auto;
  grid-template-areas: 'kind kind' 'freq q' 'gain gain';
  justify-content: space-between;
  align-content: start;
  padding: 2px 0 var(--space-4);
  background: var(--bg);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--cut) + 1px), calc(100% - var(--cut) + 1px) 100%, 0 100%);
}
.number {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.freq {
  grid-area: freq;
}
.q {
  grid-area: q;
  align-items: flex-end;
  color: var(--dim);
}
.gain {
  grid-area: gain;
  color: var(--you);
}
.value,
.target {
  min-height: 22px;
  padding: 0 5px;
  line-height: 22px;
}
span.value[role='slider'] {
  cursor: ew-resize;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
}
.none {
  color: var(--dim);
}
.target {
  color: var(--original);
}
.wide {
  grid-area: kind;
  justify-self: start;
}
</style>
