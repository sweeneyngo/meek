<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { type AddingState, type News, WAYS } from './adding'
import type { Care } from './care'
import CoverPane from './CoverPane.vue'
import type { Line } from './line'
import Button from './parts/Button.vue'
import NewSong from './parts/NewSong.vue'
import Pane from './parts/Pane.vue'
import SongList from './parts/SongList.vue'
import YourVocal from './parts/YourVocal.vue'
import { busy, wrongWith } from './session'
import SongCare from './SongCare.vue'
import type { Takes } from './takes'
import TakesPane from './TakesPane.vue'

const props = defineProps<{
  adding: AddingState
  care: Care
  takes: Takes
  line: Pick<Line, 'act' | 'give' | 'typed'>
  /** Nothing that you have set would be lost with a new take. */
  isFree?: boolean
  /** A new take would take the place of a finished song that was never saved. */
  isUnsaved?: boolean
  /** You have set or kept something, which a new take starts without. */
  isTouched?: boolean
  isNarrow?: boolean
}>()

const shown = computed(() => props.adding.shown.value)
const songs = computed(() => props.adding.songs.value)
const names = computed(() => songs.value.map(({ name }) => name))
const song = computed(() => props.adding.song.value)
const isEmpty = computed(() => props.adding.view.value.kind === 'empty')
/** A new song has the whole screen. Its files are still there after you have looked elsewhere. */
const isForm = computed(() => props.adding.isForm.value)
const cover = useTemplateRef('cover')
/** Its last check can't be read. A song that can't be read at all says so where it would be. */
const warning = computed(() => (song.value?.damaged ? wrongWith(song.value.damaged) : null))
/** What is wrong with a file of the open song. Its two files come first: a vocal held against the wrong ones says little. Once there is a finished song, you have gone on with your vocal. */
const doubt = computed(() => song.value?.wrong ?? (song.value?.finished ? undefined : song.value?.check?.wrong) ?? undefined)
/** The songs that you can put right without all of their files. */
const mends = computed(() => songs.value.filter(({ wrong }) => wrong).map(({ name }) => name))
/** What its original's files keep from meek. With the wrong ones, that says nothing. */
const unheard = computed(() => (song.value?.wrong ? undefined : song.value?.unheard?.full))
/** The open song when it can't be read, to add it again. */
const lost = computed(() => (props.adding.view.value.kind === 'failed' ? props.adding.damaged.value.find(({ name, damaged }) => name === props.adding.selected.value && damaged?.what === 'song')?.name : undefined))

/** Without a vocal, that is what a song needs next. */
const isUnsung = (name: string) => songs.value.some((one) => one.name === name && one.checked === null)

function open(name: string) {
  props.line.act('song', name)
  // The one that is open stays as it was before you looked at the list.
  if (name === props.adding.selected.value) props.adding.goBack()
  else props.adding.close()
}

/** To what a line of news is about: the form, or that song's vocal, or its blocks once they are there. A song that is there says itself what is wrong with its files. */
function see({ pane, name, wrong, isBusy, isThere }: News) {
  if (isThere) {
    open(name)
    return
  }
  const isUnfinished = isBusy === true || wrong !== undefined
  if (pane !== 'vocal' && isUnfinished) {
    props.adding.open('new', pane === 'form' ? '' : name)
    return
  }
  props.line.act('song', name)
  if (isUnfinished || isUnsung(name)) props.adding.open('vocal')
  else props.adding.close()
}

/** Picked where it is asked for, a vocal is written down as the command it is, and checked. */
function vocal(file: File) {
  props.line.act('vocal', file.name)
  props.adding.hold(file)
  void props.adding.start()
}

const still = (what: string) => `meek is still listening to ${what}. Drop this one again when it is done.`
/** What meek is at where a file would go now. */
function atWork(): string | null {
  if (isForm.value) return null
  if (shown.value === 'new') return busy(props.adding.phase.value) ? props.adding.reading.value : null
  return busy(props.adding.vocal.value) ? (props.adding.file.value?.name ?? 'your vocal') : null
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') === true
/** A file over the page is never for the browser, which would open it instead of meek. */
function over(e: DragEvent) {
  if (hasFiles(e)) e.preventDefault()
}
/** Heard before any place takes the file: a place that is busy says nothing by itself. */
function landing(e: DragEvent) {
  if (!hasFiles(e)) return
  const what = shown.value ? atWork() : null
  props.adding.note.value = what === null ? '' : still(what)
}
/** A drop beside every place takes you to the right one, and starts nothing. */
function drop(e: DragEvent) {
  if (!hasFiles(e) || e.defaultPrevented) return
  e.preventDefault()
  take([...(e.dataTransfer?.files ?? [])])
}
/** On the page of a finished song nobody has asked for the blocks, so the next take goes the way of the first. */
function forAnother(files: File[]) {
  props.line.act('another', 'take')
  void nextTick(() => cover.value?.land(files, 'you'))
}
function take(files: File[]) {
  const [file] = files
  if (!file) return
  const isElsewhere = !isForm.value
  if (shown.value === 'finished' && files.length === 1) return forAnother(files)
  if (isForNew(files.length)) props.line.act('new', `song ${lost.value ?? ''}`.trim())
  // The form may only just have been opened.
  if (isForm.value) void nextTick(() => cover.value?.land(files, undefined, { isNew: isElsewhere }))
  else if (shown.value === 'new') forNewSong(files.length)
  else forVocal(file)
}
/** One file is one more take of the open song, and several are a new song, or its next take if they are the same two again. */
const isForNew = (count: number) =>
  // The demo says there why it can't.
  lost.value !== undefined || props.adding.demo !== undefined || (shown.value !== 'new' && (shown.value === 'songs' || isEmpty.value || count > 1))
/** Which of a song's files this one is to replace, only you know. */
function forNewSong(count: number) {
  const what = atWork()
  props.adding.note.value = what === null ? `Drop ${count > 1 ? 'each' : 'it'} on its own row.` : still(what)
}
/** On the blocks, one more take of your vocal is what comes next, and there is nothing to ask. */
const isNext = () => props.isFree && shown.value === null && song.value?.check?.source === 'vocal' && props.adding.source.value === 'vocal'
/** Held, not checked: you may have to say first that it is your whole mix, and it may replace what you have set. */
function forVocal(file: File) {
  // Without a song, the command says why not.
  if (!song.value) {
    props.line.act('vocal', file.name)
    return
  }
  const what = atWork()
  if (what === null) {
    if (isNext()) return vocal(file)
    props.line.act('vocal', file.name)
    props.adding.hold(file)
    return
  }
  props.adding.open('vocal')
  props.adding.note.value = still(what)
}

/** Escape closes what is open, unless it was for the line or a list. */
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !e.defaultPrevented && props.line.typed.value === null && shown.value) props.adding.goBack()
}

/** The focus goes to what was opened, and on a phone that starts at its top again. The line gives the focus back to where it was first, so this comes after. */
const root = useTemplateRef<HTMLElement>('root')
function start() {
  if (!root.value) return
  root.value.scrollTop = 0
  root.value.focus()
}
watch(
  () => props.adding.opens.value,
  () => setTimeout(start),
)

onMounted(() => {
  window.addEventListener('dragover', over)
  window.addEventListener('drop', landing, true)
  window.addEventListener('drop', drop)
  window.addEventListener('keydown', escape)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragover', over)
  window.removeEventListener('drop', landing, true)
  window.removeEventListener('drop', drop)
  window.removeEventListener('keydown', escape)
})
</script>

<template>
  <div ref="root" class="adding" :class="{ open: shown, whole: shown === 'finished' || isForm }" tabindex="-1" @change="adding.note.value = ''">
    <p v-if="adding.note.value" class="wrong" role="alert">! {{ adding.note.value }}</p>
    <p v-for="one in adding.news.value" :key="`${one.pane} ${one.name} ${one.isBusy}`" :class="{ wrong: one.wrong }" :role="one.wrong ? 'alert' : 'status'">{{ one.wrong ? `! ${one.text}` : one.text }} <Button text="see it" @click="see(one)" /></p>
    <p v-if="warning && shown !== 'songs'" class="wrong" role="alert">! {{ warning }}</p>
    <template v-if="doubt && (!shown || shown === 'vocal')">
      <p class="wrong" role="alert">! {{ doubt.why }}</p>
      <p v-if="doubt.hint" class="hint">{{ doubt.hint }}</p>
      <div v-if="song?.wrong || shown !== 'vocal'" class="ways">
        <Button :text="WAYS[doubt.kind].text" @click="line.act(...WAYS[doubt.kind].does(song?.name ?? ''))" />
        <Button v-if="song?.wrong" text="go on anyway" @click="adding.goOn()" />
      </div>
    </template>
    <p v-if="unheard && (!shown || shown === 'vocal')" role="status">
      {{ unheard }}
      <template v-if="adding.demo === undefined && song">You don't have to.{{ song.check ? ' Adding it again clears your last check.' : '' }} <Button text="add it again" @click="line.act('new', `song ${song.name}`)" /></template>
    </p>
    <p v-if="lost !== undefined && !shown && adding.demo === undefined"><Button text="add it again" @click="line.act('new', `song ${lost}`)" /></p>
    <Pane v-if="shown === 'songs'" title="songs" is-closable @close="adding.goBack()">
      <SongList :items="songs" :model-value="adding.selected.value ?? undefined" @pick="open" @add="line.act('new', 'song')" />
      <SongCare v-if="adding.demo === undefined" :care="care" :line="line" />
    </Pane>
    <CoverPane v-if="isForm" ref="cover" :adding="adding" :line="line" :is-narrow="isNarrow === true" :is-touched="isTouched" />
    <!-- With no song there is no list that has the deleted ones, and here is all there is to see. -->
    <SongCare v-if="isForm && adding.demo === undefined && songs.length === 0 && care.bin.value.deleted.length > 0" :care="care" :line="line" />
    <!-- A song that is there gets other files. It stays while you look elsewhere, with the files you picked. -->
    <Pane v-if="adding.demo === undefined" v-show="shown === 'new' && !isForm" :title="`the files of ${adding.name.value}`" is-closable @close="adding.goBack()">
      <NewSong :key="adding.added.value" :name="adding.name.value" :existing="names" :mends="mends" :phase="adding.phase.value" @update:name="(to: string) => (adding.name.value = to)" @listen="adding.listen" @swap="line.act('swap')" @anyway="adding.goOn()" />
    </Pane>
    <Pane v-if="shown === 'vocal'" title="vocal" is-closable @close="adding.goBack()">
      <!-- The demo takes no file. It has its one check to look at. -->
      <YourVocal v-if="song && adding.demo === undefined" :song="song.name" :model-value="adding.source.value" :phase="adding.vocal.value" :file="adding.file.value?.name" :replaces="song.check !== null" :is-unsaved="isUnsaved" :waits="adding.file.value !== undefined" @update:model-value="(to) => to && (adding.source.value = to)" @pick="vocal" @listen="adding.start()" />
      <p v-else-if="!song" role="status">loading</p>
      <!-- Also with no last check: measuring the original again clears that one and keeps these. -->
      <TakesPane v-if="takes.list.value.length > 0" :takes="takes" @act="line.act" />
    </Pane>
    <!-- The finished song, which the page draws. -->
    <slot v-if="shown === 'finished'" />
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
/* The finished song and the form for a new one have all of the screen. */
.whole {
  width: 100%;
  min-height: 0;
}
/* The last line lies over the end of the page, so a take that comes into view stops above it. */
.adding :deep(.takes li) {
  scroll-margin-bottom: 72px;
}
/* It is focused for the keyboard to start here, and is no control, so no ring goes round the page. */
.adding:focus {
  outline: none;
  box-shadow: none;
}
.wrong {
  color: var(--you);
}
.ways {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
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
