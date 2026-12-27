<script setup lang="ts">
/** A new song, from nothing to `finish`: three lanes that say which files they need, what meek took each for, and one thing to press at a time. */
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import type { AddingState } from './adding'
import { GUIDE } from './api'
import { ANYWAY, ASKS, DEMO, MIXED, type Press, stepOf } from './cover-words'
import type { Line } from './line'
import Button from './parts/Button.vue'
import Lane from './parts/Lane.vue'
import Pane from './parts/Pane.vue'
import { type InFile, singerIn } from './parts/voices'
import { type LaneName, type Place, VERBS, came } from './tray'
import type { Is, TrayFile } from './types'

const props = defineProps<{ adding: AddingState; line: Pick<Line, 'act' | 'give'>; isNarrow: boolean }>()
const { tray, isMaking } = props.adding
const now = tray.now

const isFirst = computed(() => props.adding.songs.value.length === 0)
const isEmpty = computed(() => now.value.files.length === 0)
/** The hosted demo shows which files meek needs, and takes none. */
const isDemo = props.adding.demo !== undefined
const getMeek = () => location.assign(GUIDE)
const step = computed(() => isDemo ? DEMO : stepOf({ tray, songs: props.adding.songs.value, isMaking: isMaking.value, isNarrow: props.isNarrow }))
const title = computed(() => tray.title.value || 'your cover')
const does = ({ does: [verb, value] }: Press) => props.line.act(verb, value)

/* ---------- the files ---------- */
/** While meek listens to the next one, it may still tell what these are. */
const others = computed(() => tray.others.value.filter(({ wrong }) => wrong !== null || !tray.busy.value))
/** The singer stands out of the original once its off-vocal is there to tell the two apart. */
function soundOf(name: LaneName, { outline }: TrayFile): InFile | undefined {
  if (outline === null) return undefined
  if (name === 'you') return { voice: outline, color: 'you' }
  const music = tray.at('off-vocal')?.outline
  if (name === 'off-vocal' || !music || now.value.wrong !== null) return { music: outline, color: 'original' }
  return { music: outline, voice: singerIn(outline, music, (now.value.lag ?? 0) * now.value.fps), color: 'original' }
}
const lanes = computed(() =>
  tray.lanes.value.map(({ name, file, wrong }) => {
    const { about, more, notes } = ASKS[name]
    if (!file) return { name, about, more, notes, isOff: true }
    const isOk = wrong === undefined
    // Once the file is right, nobody needs help with it.
    return { name, file, wrong, sound: soundOf(name, file), isOff: !isOk, isHelp: !isOk, about: isOk ? (file.says ?? undefined) : undefined, notes: isOk || file.is === null ? undefined : notes }
  }),
)
const singer = computed(() => tray.at('singer'))
/** `swap` stands once, and while it is the thing to press that is on top. */
const canSwap = computed(() => tray.at('original') !== undefined && now.value.wrong === null)
/** What is to be read before you go on with files that look wrong, and which lane that stands in. */
const anyway = computed(() => {
  if (tray.stands(true) !== undefined || tray.doubt.value === null) return undefined
  return { lane: tray.doubt.value, text: now.value.wrong === null ? ANYWAY.you : ANYWAY[now.value.wrong] }
})
const isMix = tray.isMixed

const leave = ({ n, file }: TrayFile) => props.line.give('leave', file, () => ({ done: came(tray, 'leave', tray.leave(n)) }))
const answer = (n: number, is: Is) => props.line.give(VERBS[is], now.value.files.find((one) => one.n === n)?.file ?? '', () => ({ done: came(tray, VERBS[is], tray.say(n, is)) }))

/** Files that were dropped or picked, and what the last line says of them. For one place it is that command with the file, as it can be typed. */
function land(files: readonly File[], to?: Place, isPicked = false) {
  const [file] = files
  if (!file || isMaking.value || isDemo) return
  if (to !== undefined && files.length === 1) {
    props.line.give(VERBS[to], file.name, () => ({ done: came(tray, VERBS[to], tray.land(files, to, isPicked)) }))
    return
  }
  props.line.give('pick', 'files', () => ({ done: tray.land(files).then(() => `pick files  ${tray.failed.value?.why ?? now.value.says}`), meanwhile: 'pick files  listening' }))
}
defineExpose({ land })

/* ---------- the browser's own window ---------- */
const input = useTemplateRef<HTMLInputElement>('input')
let pickedFor: Place | undefined
function openWindow(to?: Place) {
  if (!input.value) return
  pickedFor = to
  input.value.multiple = to === undefined
  input.value.click()
}
/** Forgets the choice at once, so that picking the same file again counts. */
function picked() {
  const files = [...(input.value?.files ?? [])]
  if (input.value) input.value.value = ''
  land(files, pickedFor, true)
}
onMounted(() => (tray.picker.value = openWindow))
onBeforeUnmount(() => (tray.picker.value = () => undefined))

/* ---------- a drop ---------- */
/** Over which lane a file is held. Several go anywhere. */
const over = ref<LaneName | 'all' | null>(null)
const isMany = (e: DragEvent) => (e.dataTransfer?.items.length ?? 0) > 1
/** A lane hears of it first, and what is around the lanes after that. */
function onPage(e: DragEvent) {
  if (isMany(e)) over.value = 'all'
  else if (e.target instanceof Element && !e.target.closest('.file')) over.value = null
}
/** Going from one thing inside to the next is not leaving. */
function leaves({ currentTarget: place, relatedTarget: to }: DragEvent) {
  if (!(place instanceof Node && to instanceof Node && place.contains(to))) over.value = null
}
/** One file on a lane is meant for it. Whatever else is dropped is for the page, which hands it back to `land`. */
function drop(e: DragEvent, name: LaneName) {
  over.value = null
  const files = [...(e.dataTransfer?.files ?? [])]
  if (files.length !== 1) return
  e.preventDefault()
  land(files, name)
}

/* ---------- its name and its parts ---------- */
const id = useId()
const isNamed = ref(false)
watch(isEmpty, () => (isNamed.value = false))
/** Where the name is taken, it has to be seen. */
const showsName = computed(() => isNamed.value || tray.isTaken.value || tray.wrongName.value !== undefined)
/** A phone has room for it once nothing is missing. */
const canName = computed(() => tray.title.value !== '' && (!props.isNarrow || now.value.missing.length === 0 || tray.isTaken.value) && now.value.known === null && now.value.ask === null && !isMaking.value)
/** What stands in the field is what the song will be called. Emptied, it is called as its file again. */
const name = computed({ get: () => tray.name.value || tray.title.value, set: (to) => (tray.name.value = to) })
</script>

<template>
  <div class="cover-form" :class="[isNarrow ? 'by-thumb' : 'broad', { over: over === 'all' }]" @dragover="onPage" @dragleave="leaves" @drop="over = null">
    <input ref="input" type="file" accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg" aria-label="files of a new song" multiple hidden @change="picked" />
    <p v-if="isNarrow && isFirst && isEmpty">your cover, mixed like the original</p>
    <Pane :title="title" is-full :is-bare="isNarrow" :is-closable="!isFirst" class="first" :class="{ off: isEmpty }" @close="adding.close()">
      <div class="cover">
        <div class="tells" :class="{ alone: !step.next && !now.ask && !isDemo }">
          <p class="big" role="status">{{ step.big }}</p>
          <p v-if="step.about" :class="step.isWrong ? 'wrong' : 'about'">{{ step.isWrong ? `! ${step.about}` : step.about }}</p>
        </div>
        <div class="row">
          <template v-if="now.ask && !tray.busy.value"><Button v-for="one in now.ask.choices" :key="`${one.n} ${one.is}`" class="answer" :text="one.text" @click="answer(one.n, one.is)" /></template>
          <Button v-if="isDemo" class="grow" text="get meek" kind="main" @click="getMeek" />
          <Button v-if="step.next" class="grow" :text="step.next.text" kind="main" @click="does(step.next)" />
          <Button v-for="one in step.others" :key="one.text" :text="one.text" @click="does(one)" />
          <Button v-if="canName && !showsName" class="quiet" text="name and parts ▼" kind="bare" @click="isNamed = true" />
        </div>
      </div>
      <form v-if="canName && showsName" class="names" aria-label="name and parts" novalidate @submit.prevent>
        <label>name <input v-model="name" type="text" aria-label="name" autocomplete="off" autocapitalize="none" spellcheck="false" :aria-describedby="`${id}name`" /></label>
        <label>parts <input v-model="tray.sections.value" type="text" aria-label="parts" placeholder="meek finds them. or type 0:00 intro, 0:14 verse" autocomplete="off" autocapitalize="none" spellcheck="false" /></label>
        <p v-if="tray.wrongName.value" :id="`${id}name`" class="wrong" role="status">! {{ tray.wrongName.value }}</p>
      </form>
      <!-- Files that nothing can be said of yet, or that are of no use. -->
      <ul v-if="others.length > 0">
        <li v-for="one in others" :key="one.n"><span :class="{ wrong: one.wrong }">{{ one.wrong ? '! ' : '' }}{{ one.file }}: <span :class="{ about: !one.wrong }">{{ one.wrong ?? one.says }}</span></span><Button text="leave it out" :aria-label="`leave out ${one.file}`" @click="leave(one)" /></li>
      </ul>
    </Pane>

    <Pane v-for="lane in lanes" :key="lane.name" :title="lane.name" is-full class="file" :class="{ off: lane.isOff, over: over === lane.name }" @dragover="over = lane.name" @drop="drop($event, lane.name)">
      <Lane :kind="lane.name" :file="lane.file?.file" :about="lane.about" :more="lane.more" :wrong="lane.wrong" :sound="lane.sound" :notes="lane.notes" :is-help="lane.isHelp === true" :is-narrow="isNarrow">
        <div v-if="lane.file && !isMaking && !lane.isOff" class="row">
          <Button v-if="lane.name === 'off-vocal' && canSwap" text="swap" @click="line.act('swap')" />
          <Button text="change" :aria-label="`change ${lane.name === 'you' ? 'your voice' : `the ${lane.name}`}`" @click="line.act(VERBS[lane.name])" />
        </div>
        <p v-if="lane.name === 'original' && singer" class="with"><span>{{ singer.file }}: <span class="about">{{ singer.says }}</span></span> <Button text="leave it out" :aria-label="`leave out ${singer.file}`" @click="leave(singer)" /></p>
        <template v-if="(anyway?.lane === lane.name || (isMix && lane.name === 'you')) && !isMaking" #foot>
          <p v-if="anyway?.lane === lane.name" class="about">{{ anyway.text }}</p>
          <p v-else class="about">{{ MIXED }}</p>
          <div class="row">
            <Button v-if="anyway?.lane === lane.name" text="finish anyway" @click="line.act('finish', 'anyway')" />
            <Button v-if="isMix && lane.name === 'you'" text="check my mix" @click="line.act('check', 'my mix')" />
          </div>
        </template>
      </Lane>
    </Pane>
  </div>
</template>

<style scoped>
.cover-form {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  overflow-wrap: anywhere;
}
/* In a low window two lanes can have a lot to say. */
.broad {
  overflow-y: auto;
}
.first {
  flex: none;
}
/* Each as high as the others, but for one with more to say in a low window. */
.file {
  flex: 1 1 0;
}
/* Without its file, a pane looks like a block that is off. */
.off :deep(.bar) {
  background: var(--bg);
  color: var(--ink);
  border-bottom: var(--edge) solid var(--line);
}
.over {
  outline: var(--edge) dashed var(--ink);
  outline-offset: -2px;
}
.big {
  font-size: 1.5em;
  line-height: 28px;
}
.about {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-8);
}
.cover {
  display: flex;
  align-items: center;
  gap: var(--space-8) var(--space-16);
  padding: var(--space-10);
}
.tells {
  flex: 0 0 min(424px, 40%);
  min-width: 0;
}
/* With nothing to press beside it, a long name has all of the line. */
.alone {
  flex: 1 1 0;
}
.cover .row {
  flex: 1 1 0;
  min-width: 0;
}
.alone + .row {
  flex: none;
}
.grow {
  flex: 0 1 376px;
}
/* A file can have a long name. */
.answer {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.quiet {
  margin-left: auto;
  color: var(--dim);
}
.names {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4) var(--space-16);
  padding: 0 var(--space-10) var(--space-10);
}
.names label {
  flex: 1 1 260px;
  display: flex;
  align-items: center;
  gap: var(--space-8);
  color: var(--dim);
}
.names p {
  flex: 1 0 100%;
}
input[type='text'] {
  flex: 1;
  min-width: 0;
  min-height: var(--control);
  border: 0;
  border-bottom: var(--edge) solid var(--line);
  border-radius: 0;
  background: none;
  color: var(--ink);
  font: inherit;
}
input::placeholder {
  color: var(--dim);
}
ul {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin: 0;
  padding: 0 var(--space-10) var(--space-10);
  list-style: none;
}
li,
.with {
  display: flex;
  align-items: center;
  gap: var(--space-12);
}

/* On a phone the words stand over the picture, and all of it scrolls. */
.by-thumb {
  flex: 1 0 auto;
  padding: var(--space-8);
}
.by-thumb .cover {
  flex-direction: column;
  align-items: stretch;
  padding: 0;
}
.by-thumb :is(.tells, .cover .row) {
  flex: none;
}
.by-thumb .grow {
  flex: 1 1 auto;
}
.by-thumb .quiet {
  margin-left: 0;
  padding: 0;
}
.by-thumb .names {
  flex-flow: column nowrap;
  padding: var(--space-8) 0 0;
}
.by-thumb .names > * {
  flex: none;
}
.by-thumb ul {
  padding: var(--space-8) 0 0;
}
.by-thumb li,
.by-thumb .with {
  justify-content: space-between;
}
.by-thumb .file {
  flex: 1 0 auto;
  min-height: 0;
}
</style>
