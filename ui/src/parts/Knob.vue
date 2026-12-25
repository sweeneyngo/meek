<script lang="ts">
import { reactive } from 'vue'
import type { Part } from './part'

export type KnobProps = {
  label: string
  /** The block it belongs to, read aloud before the label. */
  name?: string | undefined
  /** From 0 to 1. */
  modelValue: number
  /** The value as people read it. */
  text: string
  /** Where meek would set it, from 0 to 1. Nothing when it can't tell. */
  target?: number | null | undefined
  targetText?: string | undefined
  /** For a thumb: all of it turns, from its name down to its target, and nothing in it is pressed on its own. */
  isThumb?: boolean | undefined
  /** It stands on a page that scrolls, so a thumb turns it only sideways. */
  isScrolling?: boolean | undefined
  /** Without it, the value is only there to read. */
  onType?: (() => void) | undefined
}

/** Closer than this to where meek would put it, there is nothing to take. */
const NEAR = 0.012
/** Whether meek would put it somewhere else. */
export const isFar = ({ target, modelValue, targetText, text }: Pick<KnobProps, 'target' | 'modelValue' | 'targetText' | 'text'>) =>
  typeof target === 'number' && Math.abs(target - modelValue) > NEAR && targetText !== text

/** `threshold -14.0 dB -48..0 meek -24.6`, and `thumb` at the end for one that a thumb takes as a whole. */
const LINE = /^(?<label>.+?) (?<value>[+-]?\d+(?:\.\d+)?)(?: (?<unit>\S+))? (?<lo>-?\d+(?:\.\d+)?)\.\.(?<hi>-?\d+(?:\.\d+)?)(?: meek (?<meek>[+-]?\d+(?:\.\d+)?))?(?<thumb> thumb)?$/

const share = (number: number) => Math.min(1, Math.max(0, number))

/** How a line's numbers read and stand, as fine as its value is written or its range asks. */
function scaleOfLine({ value = '', unit = '', lo, hi }: Record<string, string>) {
  const [from, span] = [Number(lo), Number(hi) - Number(lo)]
  const digits = Math.max(value.split('.')[1]?.length ?? 0, span < 10 ? 2 : Number(span < 100))
  const tail = unit === ':1' ? unit : ` ${unit}`.trimEnd()
  return { textOf: (at: number) => `${(from + at * span).toFixed(digits)}${tail}`, atOf: (number: string) => share((Number(number) - from) / span) }
}

/** A knob that a line draws. It holds its own value, as on the parts page it has nothing else to turn. */
function drawn(rest: string): Record<string, unknown> | null {
  const line = LINE.exec(rest)?.groups
  if (!line) return null
  const { label = '', value = '', meek } = line
  const { textOf, atOf } = scaleOfLine(line)
  const [at, target] = [atOf(value), meek === undefined ? null : atOf(meek)]
  const knob = reactive({ label, modelValue: at, text: textOf(at), target, targetText: target === null ? '' : textOf(target), isThumb: line['thumb'] !== undefined, isScrolling: true })
  const turn = (now: number) => Object.assign(knob, { modelValue: now, text: textOf(now) })
  return Object.assign(knob, { 'onUpdate:modelValue': turn, onTake: () => turn(target ?? knob.modelValue) })
}

export const part: Part = {
  about: 'A dial with its value, and where meek would put it. Drag it, or use the arrow keys.',
  start: 'row\n  knob threshold -14.0 dB -48..0 meek -24.6\n  knob ratio 4.0 :1 1..12 meek 3.1\n  knob decay 1.85 s 0.2..8\n  knob mix 100 % 0..100 thumb',
  read: (rest) => drawn(rest) ?? 'knob threshold -14.0 dB -48..0 meek -24.6',
}

/** A spot on a ring of dots, on a grid of 28. */
function spot(degrees: number, radius: number): string {
  const turn = ((degrees - 90) * Math.PI) / 180
  return `M${Math.round(12 + radius * Math.cos(turn))} ${Math.round(12 + radius * Math.sin(turn))}h2v2h-2z`
}

const degrees = (at: number) => -135 + 270 * share(at)

/** The ring of dots up to its value and after it, the hand, and the mark outside for where meek would put it. */
function dial(value: number, want: number | null) {
  const ring = Array.from({ length: 19 }, (_, i) => -135 + 15 * i)
  const dots = (lit: boolean) => ring.filter((at) => at <= degrees(value) + 1 === lit).map((at) => spot(at, 9)).join('')
  const hand = [1, 2, 3, 4, 5, 6].map((radius) => spot(degrees(value), radius)).join('')
  return { lit: dots(true), dim: dots(false), hand, want: want === null ? '' : spot(degrees(want), 12) }
}
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { drag, notches, travel } from './drag'

const props = defineProps<KnobProps>()
const emit = defineEmits<{
  'update:modelValue': [value: number]
  take: []
  /** A thumb has hold of it. */
  hold: []
}>()

const far = computed(() => isFar(props))
const rings = computed(() => dial(props.modelValue, far.value ? (props.target ?? null) : null))
const hint = computed(() => (far.value ? `meek would pick ${props.targetText ?? ''}` : undefined))
const called = computed(() => [props.name, props.label].filter(Boolean).join(' '))

const to = (value: number) => emit('update:modelValue', Math.min(1, Math.max(0, value)))

function grab(e: PointerEvent) {
  const isTouch = e.pointerType === 'touch'
  /** Where it stood at the first move that turns it, not at the press: meek may turn it under a hand that holds still. */
  let was: number | null = null
  let now = 0
  const held = drag(e, {
    move: (moved) => {
      const by = travel(moved, isTouch, props.isScrolling)
      if (by === 0) return
      if (was === null) [was, now] = [props.modelValue, props.modelValue]
      now = Math.min(1, Math.max(0, now + by))
      to(now)
    },
    cancel: () => {
      if (was !== null && now !== was) to(was)
    },
  })
  if (!held) return
  if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
  if (props.isThumb) emit('hold')
}

const isShortcut = (e: KeyboardEvent) => e.metaKey || e.ctrlKey || e.altKey
const STEPS: Partial<Record<string, number>> = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 }

/** The page has keys of its own, such as the arrows that go through the song. What a knob uses stops at it. */
function press(e: KeyboardEvent) {
  const by = STEPS[e.key]
  const isMine = by !== undefined || (e.key === 'Enter' && props.onType !== undefined)
  if (!isMine || isShortcut(e)) return
  e.preventDefault()
  e.stopPropagation()
  if (by === undefined) props.onType?.()
  else to(props.modelValue + by)
}

/** A wheel goes a little more than a hundredth a notch. */
function wheel(e: WheelEvent) {
  const by = notches(e)
  if (by === 0) return
  e.preventDefault()
  to(props.modelValue - 0.015 * by)
}

const face = ref<HTMLElement | null>(null)
/** The button with the target goes away once it is taken, so the dial gets the focus. */
function take() {
  emit('take')
  face.value?.focus({ preventScroll: true })
}

const turns = computed(() => ({
  role: 'slider',
  tabindex: 0,
  'aria-label': called.value,
  'aria-valuemin': 0,
  'aria-valuemax': 100,
  'aria-valuenow': Math.round(props.modelValue * 100),
  'aria-valuetext': props.text,
}))
const hands = { pointerdown: grab, keydown: press, wheel }
const whole = computed(() => (props.isThumb ? { ...hands, focus: () => emit('hold'), contextmenu: (e: Event) => e.preventDefault() } : {}))
const dialled = computed(() => (props.isThumb ? {} : { ...hands, dblclick: () => emit('take') }))
</script>

<template>
  <div class="knob" :class="{ thumb: isThumb, scrolls: isScrolling }" v-bind="isThumb ? turns : {}" v-on="whole">
    <span class="label">{{ label }}</span>
    <div ref="face" class="dial" v-bind="isThumb ? {} : { ...turns, title: hint }" v-on="dialled">
      <svg viewBox="-1 -1 28 28" shape-rendering="crispEdges" aria-hidden="true">
        <path class="dim" :d="rings.dim" />
        <path class="lit" :d="rings.lit" />
        <path class="hand" :d="rings.hand" />
        <path class="want" :d="rings.want" />
      </svg>
    </div>
    <button v-if="!isThumb && onType" type="button" :aria-label="`Type a value for ${called}, now ${text}`" @click="onType()">{{ text }}</button>
    <span v-else class="value">{{ text }}</span>
    <template v-if="far && targetText">
      <span v-if="isThumb" class="target">→ {{ targetText }}</span>
      <button v-else type="button" class="target" :aria-label="`→ ${targetText}, take what meek would pick for ${called}`" @click="take">→ {{ targetText }}</button>
    </template>
  </div>
</template>

<style scoped>
.knob {
  flex: 1 1 78px;
  min-width: 78px;
  max-width: 124px;
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: nowrap;
}
.label {
  color: var(--dim);
}
.dial {
  width: var(--knob, 56px);
  height: var(--knob, 56px);
}
.dial,
.thumb {
  cursor: ns-resize;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.scrolls .dial,
.scrolls.thumb {
  touch-action: pan-y;
}
svg {
  display: block;
  width: 100%;
  height: 100%;
}
.dim {
  fill: var(--line);
}
.lit {
  fill: var(--you);
}
.hand {
  fill: var(--ink);
}
.want {
  fill: var(--original);
}
button,
.value,
.target {
  min-height: 20px;
  padding: 0 var(--space-4);
}
.target {
  color: var(--original);
}
</style>
