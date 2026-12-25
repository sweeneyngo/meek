<script lang="ts">
import { type Part, readChoices, writeChoices } from './part'
import { type Voices, songOf } from './voices'

/** Words of about half a second with a rest after every eighth, for a song that is only drawn. */
const wordy = (shift: number) => ({ from }: { from: number }) => {
  const word = Math.floor(from * 96) + shift
  return word % 8 === 7 ? 0 : 0.5 + 0.3 * Math.sin(word * 1.7) * Math.cos(word * 0.6) + 0.12 * Math.sin(from * 900)
}
export const DRAWN: Voices = { original: wordy(0), you: wordy(2) }

export const part: Part = {
  about: 'The whole song on one strip: the original above the line, you below it. Press a part to repeat it, or the wave to go there.',
  start: 'song night-train: intro 8, verse 16, [chorus] 16, break 8, outro 8',
  read(rest) {
    const read = readChoices(rest, true)
    const lengths = read?.items.map(({ about }) => Number(about)) ?? []
    const whole = lengths.reduce((sum, length) => sum + length, 0)
    if (!read || !lengths.every((length) => length > 0)) return 'song night-train: intro 8, verse 16, [chorus] 16, outro 8'
    const until = (i: number) => lengths.slice(0, i).reduce((sum, length) => sum + length, 0) / whole
    const items = read.items.map(({ name }, i) => ({ name, from: until(i), to: until(i + 1) }))
    return { label: read.label, items, modelValue: read.items.find(({ isOn }) => isOn)?.name, voices: DRAWN, ear: 'you', head: 0.4 }
  },
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import Picture from './Picture.vue'
import { seeking } from './seek'
import type { Stretch } from './voices'

const props = defineProps<{
  label: string
  items: readonly (Stretch & { name: string })[]
  voices: Voices
  /** The voice you hear. */
  ear: keyof Voices
  /** Where the song is, from 0 to 1. */
  head: number
  /** For a thumb: most parts are narrower than one, so their names are only there to read. */
  isThumb?: boolean
}>()
const emit = defineEmits<{ seek: [at: number] }>()
/** The part that repeats. */
const picked = defineModel<string | undefined>()

const repeats = computed(() => props.items.find(({ name }) => name === picked.value))
const paint = computed(() => songOf(props.voices, { ear: props.ear, cuts: props.items.slice(1).map(({ from }) => from), repeats: repeats.value }))
const wave = seeking((at) => emit('seek', at))
const across = ({ from, to }: Stretch) => ({ left: `${100 * from}%`, width: `${100 * (to - from)}%` })
</script>

<template>
  <div class="song">
    <div v-if="isThumb" class="parts" aria-hidden="true">
      <span v-for="item in items" :key="item.name" :class="{ on: picked === item.name }" :style="across(item)">{{ item.name }}</span>
    </div>
    <div v-else class="parts" role="group" aria-label="Repeat a part">
      <button v-for="item in items" :key="item.name" type="button" :style="across(item)" :title="item.name" :aria-pressed="picked === item.name" @click="picked = picked === item.name ? undefined : item.name">
        {{ item.name }}
      </button>
    </div>
    <div class="wave" role="slider" tabindex="0" aria-label="Where the song is" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(100 * head)" v-on="wave">
      <Picture :paint="paint" :label="`${label}: the original above, you below`" />
      <span class="head" aria-hidden="true" :style="{ left: `${100 * head}%` }" />
    </div>
  </div>
</template>

<style scoped>
.song {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.parts {
  flex: none;
  position: relative;
  height: 22px;
}
.parts :is(button, span) {
  position: absolute;
  height: 22px;
  padding: 0 var(--space-6);
  overflow: hidden;
  border-left: var(--edge) solid var(--line);
  color: var(--dim);
  text-align: left;
  text-overflow: ellipsis;
}
.parts span {
  line-height: 22px;
  white-space: nowrap;
}
.parts :is(button[aria-pressed='true'], .on) {
  background: var(--ink);
  color: var(--bg);
}
.wave {
  position: relative;
  flex: 1;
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
</style>
