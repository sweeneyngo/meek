<script lang="ts">
import type { InFile } from './voices'
import type { Part } from './part'

/** Help with one file: rows of a few words with a line about each. */
export type Notes = { title: string; rows: readonly (readonly [name: string, about: string])[] }
const KINDS = ['original', 'off-vocal', 'you'] as const
export type LaneKind = (typeof KINDS)[number]

const WORKS = 'lane original: the song, with its singer'

export const part: Part = {
  about: 'One file of a new song: what belongs there, or what meek takes it for and why, beside its outline.',
  start: `${WORKS}\nlane you Voice Memo 14.m4a: a voice alone\nlane off-vocal karaoke.mp3: ! this is other music than the original's`,
  read(rest) {
    const said = /^(?<what>\S+?)(?:\s+(?<file>[^:]+))?:\s*(?<about>.*?)(?:\s*!\s+(?<wrong>.+))?$/.exec(rest)?.groups
    const kind = KINDS.find((one) => one === said?.['what'])
    if (!said || !kind) return WORKS
    const { file, about, wrong } = said
    return { kind, file, about, wrong, sound: file === undefined ? undefined : ghostOf(kind) }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { animate, still } from '../glide'
import Button from './Button.vue'
import Picture from './Picture.vue'
import { fileOf, ghostOf } from './voices'

const props = defineProps<{
  kind: LaneKind
  /** What you call the file that is there. */
  file?: string | undefined
  /** What belongs here, or why meek takes the file for this. */
  about?: string | undefined
  /** A line more about what belongs here. */
  more?: string | undefined
  wrong?: string | undefined
  /** What was heard in the file. */
  sound?: InFile | undefined
  notes?: Notes | undefined
  /** The notes are what helps now, so they are open without a press. */
  isHelp?: boolean
  /** The words stand over the picture. */
  isNarrow?: boolean
}>()

/** The outline appears as it was heard, from the start to the end. */
const heard = ref(1)
let stop: () => void = still
watch(
  () => props.sound !== undefined && props.file,
  (now) => {
    stop()
    if (now === false || now === undefined) return
    heard.value = 0
    stop = animate((at) => (heard.value = at))
  },
)
onBeforeUnmount(() => stop())
const paint = computed(() => (props.sound ? fileOf(props.sound, { heard: heard.value }) : fileOf(ghostOf(props.kind), { isGhost: true })))
const label = computed(() => `${props.kind}: ${props.file ?? 'no file yet'}`)

/** On a narrow screen the notes would push everything else away, so there they only open by a press. */
const isOpen = ref(false)
watch(
  () => props.file,
  () => (isOpen.value = false),
)
const isAlwaysOpen = computed(() => props.isHelp && !props.isNarrow)
const showsNotes = computed(() => props.notes !== undefined && (isAlwaysOpen.value || isOpen.value))
</script>

<template>
  <div class="lane" :class="{ narrow: isNarrow }">
    <div class="said">
      <p v-if="file" class="file" :title="file">{{ file }}</p>
      <p v-if="wrong" class="wrong" role="alert">! {{ wrong }}</p>
      <p v-if="about" :class="file ? 'about' : 'ask'">{{ about }}</p>
      <p v-if="more && !file" class="about">{{ more }}</p>
      <div v-if="$slots['default']" class="does"><slot /></div>
      <Button v-if="notes && !isAlwaysOpen" class="notes-for" :text="`${notes.title} ${isOpen ? '×' : '▼'}`" kind="bare" :aria-expanded="isOpen" @click="isOpen = !isOpen" />
      <div v-if="$slots['foot']" class="foot"><slot name="foot" /></div>
    </div>
    <dl v-if="notes && showsNotes" class="notes" :aria-label="notes.title">
      <div v-if="isAlwaysOpen" class="top">{{ notes.title }}</div>
      <div v-for="[name, line] in notes.rows" :key="name" class="note"><dt>{{ name }}</dt><dd>{{ line }}</dd></div>
    </dl>
    <Picture v-else :paint="paint" :label="label" />
  </div>
</template>

<style scoped>
.lane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  gap: var(--space-16);
  padding: var(--space-10);
}
.said {
  flex: 0 0 min(424px, 40%);
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
  overflow-wrap: anywhere;
}
.file {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ask {
  font-size: 1.5em;
  line-height: 28px;
}
.about,
dd {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
.notes-for {
  margin: var(--space-4) 0 0 calc(-1 * var(--space-4));
  padding: 0 var(--space-4);
  color: var(--dim);
}
.does:not(:empty) {
  max-width: 100%;
  margin-top: var(--space-4);
}
.foot {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  margin-top: auto;
}
/* The words say how high the lane is, and what stands beside them fills that. Of the notes, what has no room scrolls. */
.lane canvas {
  flex: 1;
  width: 0;
  height: 0;
  min-height: max(100%, 48px);
}
.notes {
  flex: 1;
  min-width: 0;
  height: 0;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  margin: 0;
  padding-left: var(--space-16);
  border-left: var(--edge) solid var(--line);
  overflow-y: auto;
}
.note {
  display: grid;
  grid-template-columns: minmax(0, 270px) minmax(0, 1fr);
  gap: var(--space-12);
}
dd {
  margin: 0;
}
/* In a low window there are three of them all the same. */
@media (max-height: 720px) {
  .lane {
    padding-block: var(--space-6);
  }
  .said {
    gap: 0;
  }
}
.narrow {
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6) var(--space-8);
}
.narrow .said {
  flex: none;
  gap: 0;
}
.narrow .does {
  margin-top: 0;
}
.narrow .notes-for {
  padding: 0;
}
.narrow .ask {
  font-size: 1em;
  line-height: var(--text-line);
}
.narrow canvas {
  flex: 1 1 0;
  width: 100%;
  min-height: 48px;
}
.narrow .notes {
  flex: none;
  height: auto;
  min-height: 0;
  padding-left: 0;
  border-left: 0;
}
.narrow .note {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}
</style>
