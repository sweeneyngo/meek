<script lang="ts">
import { reactive } from 'vue'
import type { Part } from './part'
import { DRAWN } from './Song.vue'
import type { Voices } from './voices'

type Ear = keyof Voices

export const part: Part = {
  about: 'Play, the whole song in small, and whose voice you hear. It is there whatever else is on the phone.',
  start: 'deck 0:25 you',
  read(rest) {
    const [, clock, ear] = /^(\d+:\d\d(?:\.\d)?) (original|you)$/.exec(rest) ?? []
    if (clock === undefined) return 'deck 0:25 you'
    const deck = reactive({ text: 'play', clock, ear, voices: DRAWN, cuts: [0.125, 0.4, 0.65, 0.85], head: 0.4 })
    return Object.assign(deck, { onPlay: () => void (deck.text = deck.text === 'play' ? 'stop' : 'play'), 'onUpdate:ear': (to: string) => void (deck.ear = to) })
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import Button from './Button.vue'
import Picture from './Picture.vue'
import { type Stretch, songOf } from './voices'

const props = defineProps<{
  /** What the first button does now. */
  text: string
  clock: string
  voices: Voices
  /** Where a part of the song ends and the next begins. */
  cuts: readonly number[]
  repeats?: Stretch | undefined
  /** Where the song is, from 0 to 1. */
  head: number
  /** Whether the song itself is what is on the screen. */
  isOpen?: boolean
}>()
const emit = defineEmits<{ play: []; open: [] }>()
/** The voice you hear. */
const ear = defineModel<Ear>('ear', { required: true })
const paint = computed(() => songOf(props.voices, { ear: ear.value, cuts: props.cuts, repeats: props.repeats }))
</script>

<template>
  <div class="deck">
    <Button :text="text" kind="chosen" @click="emit('play')" />
    <button type="button" class="song" :class="{ open: isOpen }" :aria-label="`the song, at ${clock}`" :aria-expanded="isOpen" @click="emit('open')">
      <Picture :paint="paint" label="the original above, you below" />
      <span class="head" aria-hidden="true" :style="{ left: `${100 * head}%` }" />
      <span class="clock">{{ clock }}</span>
    </button>
    <button type="button" class="hear" :aria-label="`you hear ${ear === 'you' ? 'yourself' : 'the original'}, press for the other`" @click="ear = ear === 'you' ? 'original' : 'you'">
      <span :class="{ on: ear === 'original' }">original</span><span :class="{ on: ear === 'you' }">you</span>
    </button>
  </div>
</template>

<style scoped>
.deck {
  min-width: 0;
  height: 44px;
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: 0 var(--space-8);
}
.song {
  position: relative;
  flex: 1;
  min-width: 44px;
  height: 44px;
  overflow: hidden;
}
.song canvas {
  height: 100%;
}
.head {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ink);
}
.clock {
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 0 var(--space-4) var(--edge);
  background: var(--bg);
  line-height: 17px;
}
/* Over the clock, which would cover the corner of an outline. */
.open::after {
  content: '';
  position: absolute;
  inset: 0;
  border: var(--edge) solid var(--ink);
}
.song:focus-visible {
  outline-offset: -4px;
}
.hear {
  flex: none;
  height: 44px;
  display: flex;
  align-items: center;
  color: var(--dim);
}
.hear span {
  padding: 0 var(--space-6);
  line-height: var(--control);
}
.on {
  background: var(--ink);
  color: var(--bg);
}
</style>
