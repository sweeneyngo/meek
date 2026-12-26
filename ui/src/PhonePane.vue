<script setup lang="ts">
/** The middle of a narrow screen: the one pane that is open there, with all the room there is. */
import { computed } from 'vue'
import type { DawPage } from './daw-page'
import type { Line } from './line'
import MixerPane from './MixerPane.vue'
import type { openOnPage } from './open-page'
import Button from './parts/Button.vue'
import OpenBlock from './parts/OpenBlock.vue'
import Readings from './parts/Readings.vue'
import Select from './parts/Select.vue'
import SongStrip from './parts/Song.vue'
import { chainOf } from './parts/stamps'
import Steps from './parts/Steps.vue'
import type { Voices } from './parts/voices'
import Words from './parts/Words.vue'
import { type At, MIX } from './phone'
import type { Opened } from './racks'
import type { Reading } from './readings'
import type { SongPart } from './timeline'

const props = defineProps<{
  at: At
  line: Line
  opened: Opened
  editor: ReturnType<typeof openOnPage> | null
  against: readonly Reading[]
  daw: DawPage
  /** The song by its name, how loud both voices are in it, and where it is, from 0 to 1. */
  song: string
  parts: readonly SongPart[]
  voices: Voices
  head: number
  /** Why there are no blocks, and what to do about it. Nothing while meek still listens. */
  missing: { text: string; press: string } | null
}>()
const emit = defineEmits<{ seek: [at: number]; listen: [time: number] }>()

const { act, control } = props.line
const [repeat, hear, music] = [control('repeat'), control('hear'), control('music')]
const [theme, font, dither, dots] = [control('theme'), control('font'), control('dither'), control('dots')]

const rack = computed(() => (props.opened.kind === 'ready' ? props.opened.rack : null))
const chain = computed(() => (rack.value ? chainOf(rack.value) : []))
const views = [...MIX.keys()]
const view = computed(() => views.find((name) => MIX.get(name) === props.at))
const ear = computed(() => (hear.value.modelValue === 'original' ? 'original' : 'you'))
</script>

<template>
  <main class="middle" :data-pane="at">
    <Words v-if="view && rack" class="views" label="the mix as" :items="views" :model-value="view" @update:model-value="(name) => act('show', MIX.get(name))" />
    <template v-if="at === 'chain'">
      <Steps v-if="rack" :items="chain" label="Your blocks" @update:model-value="(name) => act(name)" @flip="(name) => act('bypass', name)" />
      <p v-else-if="missing" class="note">{{ missing.text }} <Button :text="missing.press" @click="act('vocal')" /></p>
      <p v-else class="note" role="status">listening to your vocal</p>
    </template>
    <Readings v-else-if="at === 'against the original'" :rows="against" />
    <MixerPane v-else-if="at === 'in your DAW' && rack" class="scrolled" :rack="rack" :view="daw" @act="act" @listen="(time) => emit('listen', time)" />
    <div v-else-if="at === 'block' && editor && rack" class="open" v-bind="editor.hold.heard">
      <p v-if="editor.forYou.value" class="for-you" role="status">{{ editor.forYou.value }}</p>
      <p v-if="editor.leaves.value" class="leaves" role="status">{{ editor.leaves.value }}</p>
      <OpenBlock :key="rack.open.value" v-bind="editor.block.value" />
    </div>
    <div v-else-if="at === 'song'" class="form beside">
      <SongStrip class="whole" :label="song" :items="parts" :model-value="repeat.modelValue" :voices="voices" :ear="ear" :head="head" is-thumb @seek="(to) => emit('seek', to)" />
      <!-- A thumb on the wave goes through the song, so these scroll by themselves. -->
      <div class="rows">
        <Words v-if="parts.length > 0" v-bind="repeat" label="repeat" />
        <Words v-bind="hear" label="hear" />
        <Words v-bind="music" label="music" />
      </div>
    </div>
    <div v-else-if="at === 'look'" class="form scrolled">
      <!-- A list of the phone's own, where every name has the room it needs. -->
      <label>colors <Select v-bind="theme" label="Theme" /></label>
      <label>typefaces <Select v-bind="font" label="Typefaces" /></label>
      <Words v-bind="dither" label="dither" />
      <Words v-bind="dots" label="dot size" />
    </div>
  </main>
</template>

<style scoped>
.middle {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.views {
  flex: none;
  padding: 0 var(--space-8);
}
/* Which one is white says it. A screen reader still hears what the group is for. */
.views :deep(.label) {
  display: none;
}
.note {
  padding: var(--space-10);
}
.scrolled {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.middle > :deep(.steps) {
  flex: 1;
  min-height: 0;
}
.middle > :deep(.readings) {
  flex: 1;
  overscroll-behavior: contain;
}
.open {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  margin: var(--space-6) var(--space-4);
}
.open > :deep(.open-block) {
  flex: 1;
  min-height: 0;
  height: auto;
}
.for-you,
.leaves {
  flex: none;
}
.for-you {
  color: var(--you);
}
/* Nothing here is for anyone to do. */
.leaves {
  color: var(--dim);
}
/* On a low screen the knobs need the room. How far off it is comes first, so that stays. */
@media (max-height: 640px) {
  .leaves {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
}
/* On the smallest ones there isn't even room for that. The word and the picture still say that something is left. */
@media (max-height: 480px) {
  .leaves {
    display: none;
  }
}
/* Narrower than its strips need, so that it is the list, track by track. A press on a strip would lead away from it. */
.scrolled :deep(.mixer) {
  max-width: 540px;
}
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-8);
}
.form > :deep(*) {
  flex: none;
}
.beside {
  flex: 1;
  min-height: 0;
}
.form > .whole {
  flex: 1 0 clamp(86px, 30%, 160px);
}
.whole :deep(.wave) {
  min-height: 0;
}
.beside > .rows {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.rows > :deep(*) {
  flex: none;
}
/* Lying down there is more room beside the wave than under it. */
@media (min-width: 560px) and (max-height: 599px) {
  .beside {
    flex-direction: row;
  }
  .form > .whole,
  .beside > .rows {
    flex: 1 1 0;
    min-width: 0;
  }
}
label {
  display: flex;
  align-items: center;
  gap: var(--space-8);
}
</style>
