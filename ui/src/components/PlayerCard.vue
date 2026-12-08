<script setup lang="ts">
import { stamp } from '../format'
import { SOURCES, type Player } from '../player'
import type { Song } from '../types'
import Icon from './Icon.vue'
import PhraseChart from './PhraseChart.vue'

defineProps<{ song: Song; player: Player }>()
</script>

<template>
  <section class="card player">
    <header>
      <h2>{{ song.name }}</h2>
      <p>Vocal level against the instrumental, phrase by phrase. Click anywhere to listen from there.</p>
    </header>
    <div class="body">
      <PhraseChart :song="song" :time="player.time.value" @seek="player.seek" />
    </div>
    <footer>
      <button
        class="btn primary play"
        type="button"
        :aria-label="player.playing.value ? 'Pause' : 'Play'"
        :disabled="!player.has(player.current.value)"
        @click="player.toggle"
      >
        <Icon :name="player.playing.value ? 'pause' : 'play'" :size="22" />
      </button>
      <span class="clock">{{ stamp(player.time.value) }} <span class="muted">/ {{ stamp(song.duration) }}</span></span>
      <div class="sources" role="radiogroup" aria-label="What to listen to">
        <button
          v-for="s in SOURCES"
          :key="s.name"
          type="button"
          role="radio"
          :aria-checked="player.current.value === s.name"
          :class="{ on: player.current.value === s.name }"
          :disabled="!player.has(s.name)"
          @click="player.use(s.name)"
        >
          {{ s.label }}
        </button>
      </div>
      <span v-if="!player.has('yours')" class="muted note">Run a check to hear your mix here.</span>
      <span v-if="player.error.value" class="banner bad note">{{ player.error.value }}</span>
      <span class="muted keys">Space plays · 1 2 3 switch · ← → skip 5 s</span>
    </footer>
  </section>
</template>

<style scoped>
.play {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  justify-content: center;
  padding: 0;
}
.clock {
  font-weight: 650;
  min-width: 120px;
}
.sources {
  display: inline-flex;
  background: var(--sunken);
  border-radius: 12px;
  padding: 3px;
  gap: 3px;
}
.sources button {
  border: none;
  background: none;
  border-radius: 9px;
  padding: 6px 14px;
  font-weight: 650;
  cursor: pointer;
  color: var(--ink-2);
}
.sources button.on {
  background: var(--card);
  color: var(--ink);
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.15);
}
.sources button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.note {
  font-size: 13px;
}
.keys {
  margin-left: auto;
  font-size: 13px;
}
@media (max-width: 700px) {
  .keys {
    display: none;
  }
}
</style>
