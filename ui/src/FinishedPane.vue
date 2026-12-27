<script setup lang="ts">
/** The finished song in the blocks' place, or why there is none. */
import { computed } from 'vue'
import { type Finishing, lengthOf } from './finishing'
import type { Line } from './line'
import Button from './parts/Button.vue'
import Pane from './parts/Pane.vue'
import SongStrip from './parts/Song.vue'
import type { Voices } from './parts/voices'
import type { SongPart } from './timeline'

const props = defineProps<{
  finishing: Finishing
  line: Pick<Line, 'act'>
  song: string
  take?: number | undefined
  parts: readonly SongPart[]
  voices: Voices
  head: number
  /** A narrow screen has the song and what plays it further down already. */
  isNarrow: boolean
  isPlaying: boolean
}>()
const emit = defineEmits<{ seek: [at: number]; close: [] }>()

const made = computed(() => props.finishing.made.value)
const refused = computed(() => props.finishing.refused.value)
const fits = computed(() => props.finishing.fits.value)
const name = computed(() => (props.take === undefined ? props.song : `${props.song}, take ${props.take}`))
/** The files of the song are wrong, or only your vocal is. */
const isOfSong = computed(() => refused.value?.says.some(({ line }) => line?.startsWith('new')) === true)

/** What it plays is the finished song, whatever you have listened to before. */
function play() {
  if (props.isPlaying) return props.line.act('stop')
  props.line.act('hear', 'you')
  props.line.act('music', 'on')
  props.line.act('play')
}
/** A line of meek's is a command, typed out. */
function see(line: string) {
  const [verb = '', ...rest] = line.split(' ')
  props.line.act(verb, rest.join(' '))
}
</script>

<template>
  <Pane :title="finishing.title.value" is-closable @close="emit('close')">
    <div v-if="refused" class="finished">
      <p class="wrong">! {{ refused.why }}</p>
      <p v-for="{ text } in refused.says" :key="text">{{ text }}</p>
      <Button v-if="isOfSong" class="wide" text="new song" kind="main" @click="line.act('new', `song ${song}`)" />
      <Button v-else class="wide" text="drop another vocal" kind="main" @click="line.act('vocal')" />
      <p class="about">If meek is wrong about it, go on all the same.</p>
      <Button class="wide" text="finish anyway" :is-waiting="finishing.isWorking.value" @click="line.act('finish', 'anyway')" />
    </div>
    <div v-else-if="made" class="finished">
      <p>{{ name }}. {{ lengthOf(made) }}, {{ made.loud }}.</p>
      <p v-if="!fits">You have changed something since. Finish it once more: what you set stays.</p>
      <template v-if="!fits">
        <p v-for="{ name: block, parts: there } in finishing.evened.value" :key="block">What you turned in {{ block }} now counts in {{ there }} too, as you hear it. With undo, meek’s own is back there.</p>
      </template>
      <div class="row">
        <Button v-if="!isNarrow" class="play" :text="isPlaying ? 'stop' : 'play'" @click="play" />
        <Button class="wide" :text="finishing.word.value" kind="main" :is-waiting="finishing.isWorking.value" @click="line.act(finishing.word.value)" />
      </div>
      <template v-if="fits">
        <p class="about">Your voice on the off-vocal, {{ made.sound ? 'the way “you” plays it' : 'but there is no room here to play it, so “you” plays your blocks' }}. It goes into your downloads as {{ finishing.file.value }}.</p>
        <p v-if="made.live && made.sound" class="about">{{ made.live }}</p>
      </template>
      <SongStrip v-if="!isNarrow" class="strip" :label="song" :items="parts" :voices="voices" ear="you" :head="head" @seek="(to) => emit('seek', to)" />
      <template v-if="fits && finishing.apart.value.length > 0">
        <h2>What you set stays</h2>
        <ul>
          <li v-for="{ name: block, word } in finishing.apart.value" :key="block">
            <span>{{ block }} is still {{ word }}. finish leaves it as you set it, “match {{ block }}” doesn’t</span>
            <Button :text="block" @click="see(block)" />
          </li>
        </ul>
      </template>
      <template v-if="made.says.length > 0">
        <h2>{{ fits ? 'What meek can’t change' : 'What meek said of the song before' }}</h2>
        <ul>
          <li v-for="{ text, line: leads } in made.says" :key="text">
            <span>{{ text }}</span>
            <Button v-if="leads" :text="leads" @click="see(leads)" />
          </li>
        </ul>
      </template>
      <p class="about">Listen before you publish: meek measures, and can’t hear whether it is good.</p>
    </div>
  </Pane>
</template>

<style scoped>
.finished {
  display: flex;
  flex-direction: column;
  gap: var(--space-10);
  min-width: 0;
  overflow-wrap: anywhere;
}
.row {
  display: flex;
  gap: var(--space-8);
}
/* It is as wide when it says stop. */
.play {
  width: 96px;
}
.wide {
  flex: 1 0 auto;
}
.about,
h2 {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
.strip {
  flex: none;
  height: 110px;
}
h2 {
  margin: 0;
  font: inherit;
}
ul {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-10);
}
li span {
  min-width: 0;
}
</style>
