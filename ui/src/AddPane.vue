<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { AddingState } from './adding'
import type { Line } from './line'
import Button from './parts/Button.vue'
import NewSong from './parts/NewSong.vue'
import Pane from './parts/Pane.vue'
import SongList from './parts/SongList.vue'
import YourVocal from './parts/YourVocal.vue'
import { busy, wrongWith } from './session'

const props = defineProps<{ adding: AddingState; line: Pick<Line, 'act' | 'typed'> }>()

const shown = computed(() => props.adding.shown.value)
const songs = computed(() => props.adding.songs.value)
const names = computed(() => songs.value.map(({ name }) => name))
const song = computed(() => props.adding.song.value)
const isEmpty = computed(() => props.adding.view.value.kind === 'empty')
/** With no song yet there is nothing to go back to. */
const isClosable = computed(() => !(isEmpty.value && shown.value === 'new'))
/** What meek is at, for whoever looks elsewhere meanwhile. */
const working = computed(() => {
  if (busy(props.adding.phase.value) && shown.value !== 'new') return { pane: 'new', text: `listening to ${props.adding.reading.value}` } as const
  return busy(props.adding.vocal.value) && shown.value !== 'vocal' ? ({ pane: 'vocal', text: 'listening to your vocal' } as const) : null
})
/** Its last check can't be read. A song that can't be read at all says so where it would be. */
const warning = computed(() => (song.value?.damaged ? wrongWith(song.value.damaged) : null))
/** The open song when it can't be read, to add it again. */
const lost = computed(() => (props.adding.view.value.kind === 'failed' ? props.adding.damaged.value.find(({ name, damaged }) => name === props.adding.selected.value && damaged?.what === 'song')?.name : undefined))

function open(name: string) {
  props.line.act('song', name)
  props.adding.close()
}

/** Picked or dropped, a vocal is written down as the command it is, and checked. */
function vocal(file: File) {
  if (busy(props.adding.vocal.value)) return
  props.line.act('vocal', file.name)
  void props.adding.check(file)
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') === true
/** A file over the page is never for the browser, which would open it instead of meek. */
function over(e: DragEvent) {
  if (hasFiles(e)) e.preventDefault()
}
/** A drop beside every place takes you to the right one. */
function drop(e: DragEvent) {
  if (!hasFiles(e) || e.defaultPrevented) return
  e.preventDefault()
  const file = e.dataTransfer?.files[0]
  // Which of a new song's three files this is, only you know: there it takes a drop on its own row.
  if (file && shown.value !== 'new') take(file)
}
function take(file: File) {
  // The demo says why it can't.
  if (props.adding.demo !== undefined) props.line.act('vocal', file.name)
  else if (lost.value !== undefined) props.line.act('new', `song ${lost.value}`)
  else if (shown.value === 'songs' || isEmpty.value) props.line.act('new', 'song')
  else if (song.value) vocal(file)
  else props.line.act('vocal', file.name)
}

/** Escape closes what is open, unless it was for the line or a list. */
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !e.defaultPrevented && props.line.typed.value === null && shown.value) props.adding.close()
}

onMounted(() => {
  window.addEventListener('dragover', over)
  window.addEventListener('drop', drop)
  window.addEventListener('keydown', escape)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragover', over)
  window.removeEventListener('drop', drop)
  window.removeEventListener('keydown', escape)
})
</script>

<template>
  <div class="adding" :class="{ open: shown }">
    <p v-if="warning && shown !== 'songs'" class="wrong" role="alert">! {{ warning }}</p>
    <p v-if="lost !== undefined && !shown && adding.demo === undefined"><Button text="add it again" @click="line.act('new', `song ${lost}`)" /></p>
    <p v-if="working" role="status">{{ working.text }} <Button text="see it" @click="adding.open(working.pane)" /></p>
    <Pane v-if="shown === 'songs'" title="songs" :is-closable="isClosable" @close="adding.close()">
      <SongList :items="songs" :model-value="adding.selected.value ?? undefined" @pick="open" @add="line.act('new', 'song')" />
    </Pane>
    <!-- It stays while you look elsewhere, with the files you picked. -->
    <Pane v-if="adding.demo === undefined" v-show="shown === 'new'" title="new song" :is-closable="isClosable" @close="adding.close()">
      <NewSong :key="adding.added.value" :name="adding.name.value" :existing="names" :phase="adding.phase.value" @listen="adding.listen" />
    </Pane>
    <Pane v-if="shown === 'vocal'" title="vocal" :is-closable="isClosable" @close="adding.close()">
      <YourVocal v-if="song" :song="song.name" :model-value="adding.source.value" :phase="adding.vocal.value" :file="adding.dropped.value" @update:model-value="(to) => to && (adding.source.value = to)" @pick="vocal" />
      <p v-else role="status">loading</p>
    </Pane>
  </div>
</template>

<style scoped>
.adding {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  width: min(560px, 100%);
  margin: 0 auto;
}
/* Closed, it takes no room of its own. */
.adding:not(.open) {
  display: contents;
}
/* It has the song's place. */
.open {
  flex: 1;
}
.wrong {
  color: var(--you);
}
/* Drawn as high as any button, with room for a thumb around it. */
@media (hover: none), (max-width: 560px) {
  p > button {
    position: relative;
    margin: 8px 0;
  }
  p > button::after {
    content: '';
    position: absolute;
    inset: calc(50% - 22px) 0;
  }
}
</style>
