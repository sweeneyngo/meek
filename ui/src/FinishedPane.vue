<script setup lang="ts">
/** The finished song, which has the whole screen: play it, save it, hold it against the original and against your take as it came. Or why there is none. */
import { computed, ref } from 'vue'
import { WAYS } from './adding'
import { type Finishing, lengthOf } from './finishing'
import type { Ear } from './graph'
import type { Line } from './line'
import Button from './parts/Button.vue'
import Pane from './parts/Pane.vue'
import Picture from './parts/Picture.vue'
import { seeking } from './parts/seek'
import { fileOf, songOf, voicesOf } from './parts/voices'
import type { Say, Song } from './types'

const props = defineProps<{
  finishing: Finishing
  line: Pick<Line, 'act'>
  song: Song
  take?: number | undefined
  /** How far the fader turns your take up, in dB. */
  level: number
  /** Where the song is, from 0 to 1. */
  head: number
  ear: Ear
  isNarrow: boolean
  isPlaying: boolean
  /** Its sound is still on its way. */
  isLoading: boolean
  /** The music is off. */
  isAlone: boolean
}>()
const emit = defineEmits<{ seek: [at: number] }>()

const about = computed(() => props.finishing.about.value)
const refused = computed(() => props.finishing.refused.value)
/** While its file is on the way, the song is already what the blocks are set to. */
const fits = computed(() => props.finishing.fits.value || props.finishing.isComing.value)

/* ---------- what it is, and the one thing to press ---------- */
/** The form with this song's files, which only waits for your voice. */
const again = () => props.line.act('another', 'take')
/** What puts it right, and which of the files it is about. */
const way = computed(() => {
  const kind = refused.value?.kind ?? 'nowhere'
  const { text, does } = WAYS[kind]
  if (kind === 'mixed' || kind === 'nowhere') return { text, file: 'vocal', press: again }
  return { text, file: 'inst', press: () => props.line.act(...does(props.song.name)) }
})
const told = computed(() => {
  const now = about.value
  if (refused.value || !now) return { big: props.finishing.title.value, small: '' }
  if (!fits.value) return { big: 'you have changed something since', small: 'finish it once more. what you set stays' }
  if (props.finishing.isSaved.value) return { big: 'saved to your downloads', small: props.finishing.file.value }
  return { big: 'your cover is finished', small: [props.take === undefined ? '' : `take ${props.take}`, lengthOf(now), now.loud].filter(Boolean).join(', ') }
})

/* ---------- what you hear ---------- */
const EARS: { ear: Ear; name: string }[] = [{ ear: 'original', name: 'the original' }, { ear: 'you', name: 'your cover' }, { ear: 'before', name: 'you before' }]
/** Without a finished song there is only your take, as the blocks have it now. */
const ears = computed(() => (refused.value ? EARS.slice(0, 2).map((one) => (one.ear === 'you' ? { ...one, name: 'your take' } : one)) : EARS))
/** With the music off, neither the song nor the file is what plays. */
function start() {
  if (props.isAlone) props.line.act('music', 'on')
  if (!props.isPlaying) props.line.act('play')
}
function hear(ear: Ear) {
  start()
  props.line.act('hear', ear)
}

/* ---------- the pictures ---------- */
const strip = computed(() => {
  const { orig, yours } = props.song.envelope
  const lift = props.ear === 'before' || refused.value ? 0 : props.level
  const voices = voicesOf({ orig, yours: yours?.map((db) => (db < -60 ? db : db + lift)) ?? null })
  return songOf(voices, { ear: props.ear === 'original' ? 'original' : 'you', cuts: [] })
})
const wave = seeking((at) => emit('seek', at))
const files = computed(() => {
  const { inst: music, orig, yours } = props.song.envelope
  const names = props.song.files
  return [
    { id: 'original', title: 'original', name: names?.original, paint: fileOf({ music, voice: orig, color: 'original' }) },
    { id: 'inst', title: 'off-vocal', name: names?.inst, paint: fileOf({ music: music ?? [], color: 'original' }) },
    { id: 'vocal', title: 'you', name: names?.vocal, paint: fileOf({ voice: yours ?? [], color: 'you' }) },
  ]
})

/* ---------- what meek says about it, the worst first ---------- */
const made = computed(() => props.finishing.made.value)
const unheard = computed<Say[]>(() => (made.value && !made.value.sound ? [{ text: 'there is no room here to play the file, so “your cover” plays your blocks' }] : []))
const stays = computed<Say[]>(() => props.finishing.apart.value.map(({ name, word }) => ({ text: `${name} is still ${word}. finish leaves it as you set it, “match ${name}” doesn’t`, line: name })))
/** A knob counts in every part of the song, also where meek had something else for one. */
const evened = computed<Say[]>(() => props.finishing.evened.value.map(({ name, parts }) => ({ text: `what you turned in ${name} now counts in ${parts} too, as you hear it. with undo, meek’s own is back there` })))
/** What is in the file and not in the blocks. It only matters to somebody who goes on to turn them. */
const only = computed(() => (!refused.value && fits.value && made.value?.sound ? made.value.live : ''))
const says = computed<Say[]>(() => {
  if (refused.value) return refused.value.says.filter(({ text }) => text !== '')
  const lines = about.value?.says ?? []
  return fits.value ? [...unheard.value, ...lines, ...stays.value] : [...evened.value, ...lines]
})
const isMore = ref(false)
/** As many as there is room for beside the song. All that is wrong with the files is there at once. */
const few = computed(() => (refused.value ? says.value.length : 2 - Number(props.isNarrow)))
const shown = computed(() => (isMore.value ? says.value : says.value.slice(0, few.value)))
const rest = computed(() => Math.max(0, says.value.length - few.value) + Number(only.value !== ''))
/** A line of meek's is a command, typed out. */
function see(line: string) {
  const [verb = '', ...value] = line.split(' ')
  props.line.act(verb, value.join(' '))
}
</script>

<template>
  <div class="finished" :class="isNarrow ? 'by-thumb' : 'broad'">
    <Pane :title="song.name" is-full :is-bare="isNarrow" class="out">
      <div class="cover">
        <div class="tells">
          <p class="big" role="status">{{ told.big }}</p>
          <p v-if="refused" class="wrong">! {{ refused.why }}</p>
          <p v-else class="about">{{ told.small }}</p>
        </div>
        <div v-if="refused" class="row">
          <Button class="grow" :text="way.text" kind="main" @click="way.press()" />
          <Button text="finish anyway" :is-waiting="finishing.isWorking.value" @click="line.act('finish', 'anyway')" />
        </div>
        <div v-else class="row">
          <Button class="play" :text="isPlaying ? (isLoading ? 'loading' : 'stop') : 'play'" kind="chosen" @click="isPlaying ? line.act('stop') : start()" />
          <Button class="grow" :text="finishing.text.value" :kind="finishing.isSaved.value ? 'plain' : 'main'" :is-waiting="finishing.isWaiting.value" @click="line.act(finishing.word.value)" />
          <p v-if="!isNarrow && fits && !finishing.isSaved.value" class="about into">into your downloads: {{ finishing.file.value }}</p>
        </div>
      </div>
      <div class="song">
        <div class="ears" role="group" aria-label="hear">
          <div v-for="one in ears" :key="one.ear">
            <span :class="one.ear === 'original' ? 'theirs' : 'yours'">{{ one.name }}</span>
            <Button text="hear it" :kind="ear === one.ear ? 'chosen' : 'plain'" :aria-label="`hear ${one.name}`" :aria-pressed="ear === one.ear" @click="hear(one.ear)" />
          </div>
        </div>
        <div class="wave" role="slider" tabindex="0" aria-label="Where the song is" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(100 * head)" v-on="wave">
          <Picture :paint="strip" :label="`${song.name}: the original above, you below`" />
          <span class="head" aria-hidden="true" :style="{ left: `${100 * head}%` }" />
        </div>
      </div>
      <ul v-if="says.length > 0 || isMore">
        <li v-for="{ text, line: leads } in shown" :key="text"><span>{{ text }}</span><Button v-if="leads && !refused" :text="leads" @click="see(leads)" /></li>
        <li v-if="isMore && only" class="about">{{ only }}</li>
      </ul>
      <div class="last">
        <Button v-if="rest > 0" :text="isMore ? 'less' : `${rest} more`" :aria-expanded="isMore" @click="isMore = !isMore" />
        <p v-if="!refused" class="about">{{ fits ? 'listen before you publish: meek can’t hear whether it is good' : 'what meek can’t change is from the song before' }}</p>
      </div>
      <div v-if="isNarrow && !refused" class="row"><Button text="another take" @click="again()" /><Button text="new song" @click="line.act('new', 'song')" /></div>
    </Pane>
    <div v-if="!isNarrow" class="files">
      <Pane v-for="{ id, title, name, paint } in files" :key="id" :title="title" is-full :class="{ off: refused && way.file === id }">
        <div class="file">
          <p v-if="name" :title="name">{{ name }}</p>
          <Button v-if="id === 'vocal'" text="another take" @click="again()" />
          <Picture :paint="paint" :label="`${title}${name ? `: ${name}` : ''}`" />
        </div>
      </Pane>
    </div>
  </div>
</template>

<style scoped>
.finished,
.out {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.finished {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  overflow-wrap: anywhere;
}
.big {
  font-size: 1.5em;
  line-height: 28px;
}
.about {
  color: var(--dim);
}
.wrong,
.yours {
  color: var(--you);
}
.theirs {
  color: var(--original);
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-8);
}
.cover {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-8) var(--space-16);
  padding: var(--space-10);
}
.tells {
  flex: 0 1 424px;
  min-width: 0;
}
.cover .row {
  flex: 1 1 0;
  min-width: 0;
}
.broad .grow {
  flex: 0 1 376px;
  min-width: 160px;
}
.into {
  flex: 1 1 260px;
}
/* It is as wide when it says stop. */
.play {
  width: 96px;
}
.song {
  flex: 1;
  min-height: 84px;
  display: flex;
  gap: var(--space-16);
  padding: 0 var(--space-10);
}
/* The original's word stands beside the upper half, and yours beside the lower one. */
.ears {
  flex: 0 0 192px;
  display: grid;
  grid-template-rows: 1fr auto 1fr;
  gap: var(--space-8);
}
.ears > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-8);
}
.ears > div:first-child {
  align-self: center;
}
.ears > div:nth-child(3) {
  align-self: start;
}
.wave {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 84px;
  cursor: text;
  touch-action: none;
}
.wave canvas {
  position: absolute;
  height: 100%;
}
.head {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ink);
  pointer-events: none;
}
/* With all of its lines it may be higher than there is room for. */
ul {
  flex: 0 1 auto;
  min-height: var(--control);
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  margin: var(--space-10) 0 0;
  padding: 0 var(--space-10) 2px;
  overflow-y: auto;
  list-style: none;
}
li {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-12);
}
.last {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-12);
  padding: var(--space-8) var(--space-10) var(--space-10);
}
.files {
  flex: none;
  display: flex;
  gap: var(--space-8);
}
.files > * {
  flex: 1 1 0;
}
/* The file that is wrong looks like a block that is off. */
.off :deep(.bar) {
  background: var(--bg);
  color: var(--ink);
  border-bottom: var(--edge) solid var(--line);
}
.file {
  height: 60px;
  display: flex;
  align-items: center;
  gap: var(--space-10);
  padding: var(--space-10);
}
.file p {
  flex: 0 1 auto;
  max-width: 64%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file canvas {
  flex: 1;
  width: 0;
  height: 100%;
}
/* So that all of it still stands in one row. */
@media (max-width: 1300px) {
  .tells {
    flex-basis: 320px;
  }
  .broad .grow {
    flex-basis: 200px;
  }
}

/* On a phone the words stand over the picture. */
.by-thumb {
  flex: 1 0 auto;
  padding: var(--space-8);
}
.by-thumb :deep(.body) {
  gap: var(--space-8);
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
  flex: 1;
}
.by-thumb .song {
  flex: 1 0 auto;
  flex-direction: column;
  gap: var(--space-8);
  padding: 0;
}
.by-thumb .ears {
  flex: none;
  display: flex;
  justify-content: space-between;
}
.by-thumb .ears > div {
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
}
.by-thumb .wave {
  flex: 1 0 120px;
}
.by-thumb ul {
  flex: none;
  margin: 0;
  padding: 0;
  overflow: visible;
}
.by-thumb li {
  justify-content: space-between;
}
.by-thumb .last {
  padding: 0;
}
/* Lying down there is more room beside the picture than over it. */
@media (min-width: 560px) and (max-height: 599px) {
  .by-thumb :is(.cover, .song) {
    flex-direction: row;
    align-items: stretch;
  }
  .by-thumb .cover {
    justify-content: space-between;
  }
  .by-thumb .cover .row {
    flex: 0 1 376px;
  }
  .by-thumb .ears {
    flex-direction: column;
  }
  .by-thumb .ears > div {
    flex-direction: row;
    align-items: center;
    align-self: stretch;
    gap: var(--space-8);
  }
}
</style>
