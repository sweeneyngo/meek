<script lang="ts">
import { computed, reactive } from 'vue'
import type { Unit } from '../types'
import type { BandProps, BandWhat } from './Band.vue'
import type { BlockInfoProps } from './BlockInfo.vue'
import { drawnBlock } from './drawnRack'
import type { KnobProps } from './Knob.vue'
import type { Part } from './part'
import type { PlotProps } from './Plot.vue'

/** `onStep` goes one step down or up, for the two buttons a phone has for that. */
export type EditorKnob = KnobProps & { key: string; 'onUpdate:modelValue': (at: number) => void; onTake: () => void; onStep: (by: 1 | -1) => void }
export type EditorBand = BandProps & {
  key: number
  'onUpdate:modelValue': (kind: string) => void
  onPick: () => void
  onGrab: (what: BandWhat) => void
  onTurn: (what: BandWhat, travel: number) => void
  onCancel: () => void
  onStep: (what: BandWhat, by: number) => void
  onTake: (what: BandWhat | 'kind') => void
  onType?: (what: BandWhat) => void
}
export type EditorPlot = PlotProps & {
  onSeek?: (at: number, isNew: boolean) => void
  onPick?: (name: string) => void
  onGrab?: (name: string) => void
  onMove?: (name: string, dx: number, dy: number) => void
  onCancel?: () => void
  onEnd?: () => void
  onStep?: (name: string, right: number, up: number) => void
  onWheel?: (name: string, by: number) => void
  onDrop?: (name: string) => void
  onAdd?: (x: number, y: number) => void
}

export type EditorProps = {
  plot: EditorPlot
  info: BlockInfoProps
  /** A choice that is not a knob, such as the volume moves. */
  styles?: { label: string; items: string[]; modelValue: string; 'onUpdate:modelValue': (picked: string) => void } | undefined
  knobs?: EditorKnob[] | undefined
  /** An EQ has these in place of knobs. */
  bands?: EditorBand[] | undefined
  /** The numbers of the chosen band as knobs, for a phone. */
  dials?: EditorKnob[] | undefined
  adds?: { key: string; name: string; onPick: () => void }[] | undefined
}

const UNITS: Partial<Record<string, Unit>> = { eq: 'eq', comp: 'comp', verb: 'room', echo: 'delay', fader: 'level' }

export const part: Part = {
  about: 'A block, open: its picture of both voices, and under it every knob it has.',
  start: 'editor eq\neditor comp\neditor verb\neditor echo\neditor fader',
  read(rest) {
    const unit = UNITS[rest]
    if (!unit) return 'editor comp'
    const block = drawnBlock(unit)
    /** A kind picked here has no line to be written to, so a band offers only its own. The part `band` has them all. */
    const bands = computed(() => block.value.bands?.map((band) => ({ ...band, items: [band.modelValue] })))
    const from = <K extends keyof EditorProps>(key: K) => computed(() => block.value[key])
    return reactive({ plot: from('plot'), info: from('info'), styles: from('styles'), knobs: from('knobs'), bands, adds: from('adds') })
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import Band from './Band.vue'
import BlockInfo from './BlockInfo.vue'
import Knob from './Knob.vue'
import Plot from './Plot.vue'
import Words from './Words.vue'

const props = defineProps<EditorProps>()
const controls = ref<HTMLElement | null>(null)

/** A button that goes away under the keyboard, with its card or because one more came, hands the focus to the last card. */
watch(
  () => props.bands?.length,
  async () => {
    const around = controls.value
    if (!around?.contains(document.activeElement)) return
    await nextTick()
    if (document.activeElement === document.body) [...around.querySelectorAll<HTMLElement>('.band .drop, .band [role="slider"]')].at(-1)?.focus()
  },
)
</script>

<template>
  <div class="editor">
    <div class="top">
      <Plot v-bind="plot" />
      <BlockInfo v-bind="info" />
    </div>
    <div ref="controls" class="bottom">
      <Words v-if="styles" v-bind="styles" />
      <div v-if="knobs" class="row">
        <Knob v-for="{ key, onStep, ...knob } in knobs" :key="key" v-bind="knob" :name="info.name" />
      </div>
      <div v-if="bands" class="row">
        <Band v-for="{ key, ...band } in bands" :key="key" v-bind="band" />
      </div>
      <div v-if="adds?.length" class="row">
        <button v-for="add in adds" :key="add.key" type="button" :class="{ meek: add.name.startsWith('→') }" @click="add.onPick()">{{ add.name }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The picture takes all the room the controls leave. A short pane scrolls the controls. */
.editor {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  container-type: inline-size;
}
.top {
  flex: 1 0 160px;
  display: flex;
  gap: var(--space-12);
}
.top > :first-child {
  flex: 1;
  min-width: 0;
}
.bottom {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--edge);
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-6);
}
.row > button {
  min-height: var(--control);
  padding: 0 var(--space-8);
  white-space: nowrap;
}
.meek {
  color: var(--original);
}
/* A narrow pane drops the name and what to do with the block first. */
@container (max-width: 430px) {
  .top > :last-child {
    display: none;
  }
}
</style>
