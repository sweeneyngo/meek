<script lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { type Line, createLine, plain } from '../line'
import { type Choice, type Part, readChoices } from './part'

const WORKS = 'commandline theme: signal warm black, [amber] one amber tube, ice cold glass'

/** A line that can be used and changes nothing. It knows one command, and what there is to pick from if that is written there. */
function lineOf(verb: string, choices: readonly Choice[] = []): Line {
  const now = ref(choices.find(({ isOn }) => isOn)?.name)
  const list = choices.length > 0 ? { choices: () => choices } : {}
  return createLine([{ verb, takes: '<name>', about: 'only drawn here', ...list, now: () => now.value, run: (name) => void (now.value = name) }])
}

/** `theme: signal warm black, [amber] one amber tube` is open, to pick from. Nothing of the line is read here, or using it would draw it anew. */
function drawnOpen(rest: string): Line | null {
  const read = readChoices(rest, true)
  const verb = plain(read?.label ?? '')
  if (!read || verb.includes(' ')) return null
  const line = lineOf(verb, read.items)
  line.typed.value = `${verb} `
  return line
}

/** `hear original` was done last. After a `!` it is what works instead. */
function drawnClosed(rest: string): Line {
  const [isWrong, text] = [rest.startsWith('!'), rest.replace(/^!\s*/, '')]
  const line = lineOf(text.split(/[\s:]/, 1).join(''))
  line.said.value = { text, isWrong }
  return line
}

/** What a line on the parts page draws, or one that would work. */
export function drawnLine(rest: string): { line: Line } | string {
  if (rest === '') return WORKS
  const line = /^[^!\s].*?:\s/.test(rest) ? drawnOpen(rest) : drawnClosed(rest)
  return line ? { line } : WORKS
}

export const part: Part = {
  about: 'The strip along the bottom. It shows what was done last as a command, takes the next one, and lists what fits.',
  start: 'commandline theme: signal warm black, [darkroom] everything under a red lamp, ice cold glass\ncommandline hear original\n  keyhint space play\n  keyhint / command\ncommandline ! hear: original, you',
  read: drawnLine,
  holds: true,
}
</script>

<script setup lang="ts">
import { lendFocus } from '../keys'

const props = defineProps<{
  line: Line
  /** It stays at the bottom of the screen, and its list opens over the page. */
  isDocked?: boolean
}>()
const id = useId()
const field = ref<HTMLInputElement | null>(null)
const last = ref<HTMLButtonElement | null>(null)
const isOpen = computed(() => props.line.typed.value !== null)
const isListed = computed(() => props.line.hints.value.length > 0)
/** The mark and the color of a refused command, in words. */
const aloud = computed(() => `${props.line.said.value.isWrong ? 'refused, ' : ''}${props.line.said.value.text}`)
/** A screen reader only says what is new. The same answer once more is a new one, a line that is only drawn anew is not. */
const answers = ref(0)
watch([() => props.line.said.value, () => props.line], ([, line], [, before]) => {
  if (line === before) answers.value += 1
})
/** A row that only helps is never the lit one, which is all that a screen reader hears of the list. */
const help = computed(() => props.line.hints.value.find(({ fills }) => fills === null)?.about ?? '')

/** The focus goes back to where it was, unless it has gone somewhere else by itself. A line that is only drawn anew leaves it alone, and one that was drawn open keeps it. */
let giveBack = () => last.value?.focus()
/** Whether anyone has been in the line since it opened. One that is drawn open stays open until then. */
let isUsed = false
const use = () => (isUsed = true)
watch([isOpen, () => props.line], async ([now, line], [, before]) => {
  isUsed = false
  if (line !== before) return
  const isHere = document.activeElement === field.value
  if (now) giveBack = lendFocus()
  await nextTick()
  if (now) field.value?.focus()
  else if (isHere) giveBack()
})
/** What is picked out is there to be typed over, also where the line was open already. */
watch(
  () => props.line.picked.value,
  async (pick) => {
    if (!pick) return
    await nextTick()
    field.value?.focus()
    field.value?.setSelectionRange(...pick)
  },
)
/** The lit row is always in sight. But the page doesn't scroll to a line that is only drawn, further down. */
function showLit() {
  if (props.isDocked || isUsed) document.getElementById(`${id}-${props.line.lit.value}`)?.scrollIntoView({ block: 'nearest' })
}
watch(() => [props.line.lit.value, props.line.hints.value], showLit, { flush: 'post' })

/** Safari says that the mouse moved also when only the list did. */
const isMoved = ({ movementX, movementY }: MouseEvent) => movementX !== 0 || movementY !== 0

/** Whether a press goes on beside the line. A list takes the pointer over and never says when it is done. */
let isPressed = false
function follow({ type, button, target }: PointerEvent) {
  isPressed = type === 'pointerdown' && button === 0 && !(target instanceof HTMLSelectElement)
  leave()
}
/** It closes once a press beside it is over, so that nothing moves under the pointer until then. Another window takes the focus only for a while. */
function leave() {
  setTimeout(() => {
    if (isUsed && !isPressed && document.activeElement !== field.value) props.line.close()
  })
}
/** A key that is held down after it opened or closed the line would go on in the field, or on the button that has the focus again. */
function stopHeld(e: KeyboardEvent) {
  if (!props.line.hold(e)) return
  e.preventDefault()
  e.stopPropagation()
}
const PRESSES = ['pointerdown', 'pointerup', 'pointercancel'] as const
onMounted(() => {
  PRESSES.forEach((type) => window.addEventListener(type, follow, true))
  window.addEventListener('keydown', stopHeld, true)
})
onBeforeUnmount(() => {
  PRESSES.forEach((type) => window.removeEventListener(type, follow, true))
  window.removeEventListener('keydown', stopHeld, true)
})
</script>

<template>
  <footer class="line" :class="{ docked: isDocked }">
    <div v-if="isListed" :id="`${id}-list`" class="list" role="listbox" aria-label="Commands" tabindex="-1" @mousedown.prevent>
      <div
        v-for="(hint, at) in line.hints.value"
        :id="`${id}-${at}`"
        :key="at"
        class="hint"
        role="option"
        :aria-selected="at === line.lit.value"
        :aria-disabled="hint.fills === null"
        @mousemove="(e) => isMoved(e) && line.light(at)"
        @click="line.take(hint)"
      >
        <span class="name">{{ hint.text }}</span> <span v-if="hint.about !== ''" class="about">{{ hint.about }}</span>
      </div>
    </div>
    <div class="strip">
      <span class="mark" aria-hidden="true">{{ line.said.value.isWrong && !isOpen ? '!' : '>' }}</span>
      <input
        v-if="isOpen"
        ref="field"
        :value="line.typed.value"
        role="combobox"
        aria-label="Command"
        aria-autocomplete="list"
        :aria-expanded="isListed"
        :aria-controls="isListed ? `${id}-list` : undefined"
        :aria-activedescendant="line.lit.value < 0 ? undefined : `${id}-${line.lit.value}`"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="go"
        @input="line.open(field?.value)"
        @keydown="(e) => line.press(e) && e.preventDefault()"
        @focusin="use"
        @focusout="leave"
      />
      <!-- Only out of sight while you type: the focus may go back to something in here, and nothing around it moves. -->
      <div class="rest" :class="{ away: isOpen }">
        <button ref="last" type="button" class="last" :class="{ wrong: line.said.value.isWrong, first: line.said.value.text === '' }" :aria-label="['Type a command', aloud].filter(Boolean).join(', ')" @click="line.open()">
          {{ line.said.value.text || 'type a command' }}<span class="cursor" aria-hidden="true">_</span>
        </button>
        <slot />
      </div>
    </div>
    <p class="aloud" role="status"><span :key="answers">{{ aloud }}</span></p>
    <p class="aloud" role="status">{{ help }}</p>
  </footer>
</template>

<style scoped>
.line {
  position: relative;
  min-width: 0;
  background: var(--bg);
}
.docked {
  position: sticky;
  bottom: 0;
  z-index: 5;
}
.list {
  container-type: inline-size;
  width: 96ch;
  max-width: 100%;
  --rows: calc(8 * 27px + var(--menu-top) + var(--edge));
  max-height: var(--rows);
  overflow-y: auto;
  overscroll-behavior: contain;
  border: var(--edge) solid var(--bar);
  border-top-width: var(--menu-top);
  background: var(--bg);
}
/* Over the page, for as many rows as there is room above the line. That one is taller after a long answer. */
.docked .list {
  position: absolute;
  bottom: calc(100% + var(--space-4));
  max-height: min(var(--rows), 100dvh - 100% - var(--space-8));
}
.hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-16);
  padding: 4px var(--space-10);
  overflow-wrap: anywhere;
  cursor: pointer;
}
.hint:hover {
  box-shadow: inset 0 0 0 var(--edge) currentColor;
}
.name {
  flex: 0 1 34ch;
}
.name:last-child {
  flex: auto;
}
.about {
  flex: 1 1 24ch;
  color: var(--dim);
}
/* Where the two don't fit side by side, what it does goes under its name. */
@container (max-width: 500px) {
  .name,
  .about {
    flex-basis: auto;
  }
}
.hint[aria-selected='true'],
.hint[aria-selected='true'] .about {
  background: var(--ink);
  color: var(--bg);
}
.strip {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--space-6);
}
input,
.rest {
  grid-area: 1 / 2;
}
.mark {
  line-height: var(--control);
}
.mark,
.last.wrong {
  color: var(--you);
}
.rest {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0 var(--space-8);
}
.away {
  visibility: hidden;
}
input,
.last {
  flex: 1 1 auto;
  min-width: 0;
  min-height: var(--control);
  padding: 4px var(--space-6);
}
input {
  margin: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
}
.last {
  overflow-wrap: anywhere;
  text-align: left;
  white-space: normal;
}
.first {
  color: var(--dim);
}
.cursor {
  animation: blink 1.1s steps(1) infinite;
}
@keyframes blink {
  50% {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .cursor {
    animation: none;
  }
}
.aloud {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
