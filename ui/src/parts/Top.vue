<script lang="ts">
import type { BlockAction } from './BlockInfo.vue'
import { type Part, readChoices } from './part'

const WORKS = 'top comp uneven: match comp, undo, type a command'

export const part: Part = {
  about: 'The first line of a phone: what is open, how it compares, and a list of what can be done with it.',
  start: `${WORKS}\n  button match\ntop song`,
  read(rest) {
    if (rest !== '' && !rest.includes(':')) return { title: rest, isClosable: true }
    const read = readChoices(rest)
    if (!read) return WORKS
    const [title, ...word] = read.label.split(' ')
    return { title, word: word.join(' '), isOn: true, items: read.items.map(({ name }, i) => ({ name, isMain: i === 0, onPick: () => undefined })) }
  },
  holds: true,
}
</script>

<script setup lang="ts">
import { onBeforeUpdate, onUpdated, ref } from 'vue'

withDefaults(
  defineProps<{
    title: string
    /** How the block compares. It steps aside when the title needs the room. */
    word?: string | undefined
    /** What can be done with it, the main thing first. */
    items?: readonly BlockAction[]
    /** The switch of a block. Without it, there is none. */
    isOn?: boolean | undefined
    /** For what lies over the rest: a cross, and no list. */
    isClosable?: boolean
  }>(),
  { word: undefined, items: () => [], isOn: undefined },
)
/** `pick` is said for whatever was done from the list. */
const emit = defineEmits<{ pick: [action: BlockAction]; flip: []; close: [] }>()
/** Whether its list is open. */
const isOpen = defineModel<boolean>('open', { default: false })

const root = ref<HTMLElement | null>(null)
const name = ref<HTMLElement | null>(null)
const hasFocus = () => root.value?.contains(document.activeElement) === true
/** The list and the cross go away once they are used, and the title is another one. Whoever goes by keyboard goes on from there. */
let hadFocus = false
onBeforeUpdate(() => (hadFocus = hasFocus()))
onUpdated(() => {
  if (hadFocus && document.activeElement === document.body) name.value?.focus({ preventScroll: true })
})

function pick(action: BlockAction) {
  // Before the line is opened from here, which gives the focus back to where it was.
  if (hasFocus()) name.value?.focus({ preventScroll: true })
  isOpen.value = false
  action.onPick()
  emit('pick', action)
}
</script>

<template>
  <header ref="root" class="top">
    <div class="bar">
      <div class="what">
        <h1 v-if="items.length === 0" ref="name" class="name" tabindex="-1"><span>{{ title }}</span></h1>
        <h1 v-else>
          <button ref="name" type="button" class="name" :aria-expanded="isOpen" :aria-label="`${title}, what can be done`" @click="isOpen = !isOpen"><span>{{ title }}</span><span aria-hidden="true">▼</span></button>
        </h1>
        <span v-if="word" class="word">{{ word }}</span>
      </div>
      <button v-if="isOn !== undefined" type="button" class="power" :class="{ off: !isOn }" role="switch" :aria-checked="isOn" :aria-label="`switch ${title} on or off`" @click="emit('flip')"><span /></button>
      <button v-if="isClosable" type="button" class="close" :aria-label="`close ${title}`" @click="emit('close')">
        <svg viewBox="0 0 10 10" width="10" height="10" shape-rendering="crispEdges" aria-hidden="true">
          <path d="M0 0h2v2h2v2h2V2h2V0h2v2H8v2H6v2h2v2h2v2H8V8H6V6H4v2H2v2H0V8h2V6h2V4H2V2H0z" />
        </svg>
      </button>
    </div>
    <div v-if="$slots['default']" class="end"><slot /></div>
    <!-- A press beside the list closes it, and does nothing else. -->
    <div v-if="isOpen" class="behind" @click="isOpen = false" />
    <div v-if="isOpen" class="list" role="group" :aria-label="`What to do with ${title}`">
      <button v-for="action in items" :key="action.name" type="button" :class="{ first: action.isMain }" @click="pick(action)">{{ action.name }}</button>
    </div>
  </header>
</template>

<style scoped>
.top {
  position: relative;
  min-width: 0;
  display: flex;
}
.bar {
  flex: 1;
  min-width: 0;
  height: 44px;
  display: flex;
  background: var(--bar);
  color: var(--on-bar);
}
/* What has no room beside the title wraps below it, which is out of sight. */
.what {
  flex: 1;
  min-width: 0;
  height: 44px;
  display: flex;
  flex-wrap: wrap;
  overflow: hidden;
}
h1 {
  max-width: 100%;
}
.name {
  max-width: 100%;
  min-width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: 0 var(--space-8);
}
.name span:first-child {
  overflow: hidden;
  font: var(--title-weight) var(--title-width) var(--title-size) / 44px var(--title-font);
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}
.word {
  margin-left: auto;
  padding-left: var(--space-8);
  line-height: 44px;
  white-space: nowrap;
}
.power,
.close {
  flex: 0 0 44px;
  height: 44px;
  display: grid;
  place-items: center;
}
.power span {
  width: 10px;
  height: 10px;
  border: var(--edge) solid currentColor;
  background: currentColor;
}
.off span {
  background: none;
}
svg {
  fill: currentColor;
}
/* A ring outside the bar would be cut off at the edge of the screen. */
button:focus-visible,
h1:focus-visible {
  outline: var(--edge) solid;
  outline-offset: -4px;
  outline-color: currentColor;
}
.end {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: 0 var(--space-8);
}
.end:empty {
  display: none;
}
.behind {
  position: fixed;
  inset: 0;
  z-index: 6;
}
.list {
  position: absolute;
  top: 44px;
  left: 0;
  right: 0;
  z-index: 7;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  overflow-y: auto;
  overscroll-behavior: contain;
  border: var(--edge) solid var(--bar);
  border-top-width: var(--menu-top);
  background: var(--bg);
}
.list button {
  min-height: 44px;
  padding: 0 var(--space-8);
  text-align: left;
}
.first {
  color: var(--you);
}
</style>
