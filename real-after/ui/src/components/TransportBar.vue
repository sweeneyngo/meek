<script setup lang="ts">
import type { Ear, Sound } from '../sound'

const props = defineProps<{ sound: Sound; matched: boolean }>()
const { ear, alone, playing } = props.sound
const EARS: { id: Ear; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'you', label: 'You' },
]
</script>

<template>
  <div class="transport">
    <button type="button" class="play" :aria-label="playing ? 'Pause' : 'Play'" @click="sound.toggle()">
      <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="currentColor"><path :d="playing ? 'M6 5h4.5v14H6zM13.5 5H18v14h-4.5z' : 'M8 4.5v15l12-7.5z'" /></svg>
    </button>
    <div class="ears" role="group" aria-label="What you hear">
      <button v-for="e in EARS" :key="e.id" type="button" class="ear" :class="[e.id, { matched }]" :aria-pressed="ear === e.id" @click="sound.hear(e.id)">{{ e.label }}</button>
    </div>
    <button type="button" class="plain" :aria-pressed="alone" @click="sound.solo(!alone)">Voice only</button>
  </div>
</template>

<style scoped>
.transport {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.play {
  flex: none;
  width: 64px;
  height: 56px;
  border: 0;
  border-radius: 8px;
  background: var(--ink);
  color: #fff;
  display: grid;
  place-items: center;
}
.ears {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
  gap: 6px;
}
.ear {
  flex: 0 1 150px;
  width: 150px;
  min-width: 0;
  height: 56px;
  border: 0;
  border-radius: 8px;
  background: #dde3e0;
  box-shadow: inset 0 -5px 0 var(--groove);
  font: 700 24px/1 var(--title);
}
.ear[aria-pressed='true'] {
  background: var(--original);
  box-shadow: inset 0 -5px 0 rgb(0 0 0 / 0.18);
}
.you[aria-pressed='true'] {
  background: var(--off);
}
.you.matched[aria-pressed='true'] {
  background: var(--match);
}
@media (max-width: 520px) {
  .transport {
    gap: 6px;
  }
  .play {
    width: 52px;
  }
  .plain {
    padding: 0 10px;
    line-height: 1.1;
  }
}
</style>
