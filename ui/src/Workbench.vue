<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { addressOf, followAddress } from './address'
import { api } from './api'
import { clock, running } from './format'
import { letGo, taken } from './keys'
import Button from './parts/Button.vue'
import KeyHint from './parts/KeyHint.vue'
import { DOTS, keptLook } from './parts/kept'
import Logo from './parts/Logo.vue'
import Pane from './parts/Pane.vue'
import Plot from './parts/Plot.vue'
import { DITHERS } from './parts/screen'
import Select from './parts/Select.vue'
import SongStrip from './parts/Song.vue'
import { THEMES } from './parts/themes'
import { PAIRS } from './parts/typefaces'
import { LEVELS, voicesOf, wordsOf } from './parts/voices'
import Words from './parts/Words.vue'
import { createSession } from './session'
import { createSound, moved } from './sound'
import { partsOf, pieceAt, piecesOf, timesOf } from './timeline'
import type { Song } from './types'

/** The clock redraws the page many times a second. What a list holds stays the same all the while. */
const CHOICES = { themes: THEMES.map(({ name }) => name), faces: PAIRS.map(({ name }) => name), dithers: Object.keys(DITHERS), ears: ['original', 'you'], music: ['on', 'off'] }

const { theme, faces, dither, dots } = keptLook()
const sound = createSound()
const { ear, alone, time, loop, playing, loading } = sound

/** A song starts just before its first line. */
function load(song: Song | null) {
  sound.load(song)
  if (song) sound.seek((song.phrases[0]?.[0] ?? 0) - 0.5)
}
const session = createSession(api, { load })
followAddress(session)
const { songs, selected, view } = session
const names = computed(() => songs.value.map(({ name }) => name))
const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
const oops = computed(() => (view.value.kind === 'failed' ? view.value.message : (sound.error.value ?? (song.value && moved(song.value)))))
const picked = computed({ get: () => selected.value ?? undefined, set: (name = '') => (location.hash = addressOf(name)) })
/** Adding a song, the knobs and everything else that isn't here yet. */
const today = computed(() => `./${selected.value === null ? '' : addressOf(selected.value)}`)

const length = computed(() => song.value?.duration ?? 1)
const head = computed(() => time.value / length.value)
const parts = computed(() => (song.value ? partsOf(song.value) : []))
const pieces = computed(() => (song.value ? piecesOf(song.value) : []))
const piece = computed(() => pieceAt(head.value, pieces.value))
const wide = computed(() => piece.value.to - piece.value.from)
const times = computed(() => timesOf(piece.value, length.value))

const voices = computed(() => voicesOf(song.value?.envelope ?? { orig: [], yours: null }))
const closeUp = computed(() => wordsOf(voices.value, piece.value, ear.value))
const about = computed(() => `How loud each word is from ${clock(piece.value.from * length.value)} to ${clock(piece.value.to * length.value)}, yours and the original’s`)

const hears = computed({ get: () => ear.value, set: (which) => sound.hear(which) })
const music = computed({ get: () => (alone.value ? 'off' : 'on'), set: (now) => sound.solo(now === 'off') })
const repeats = computed({
  get: () => parts.value.find(({ from }) => from * length.value === loop.value?.[0])?.name,
  set(name) {
    const part = parts.value.find((one) => one.name === name)
    sound.repeat(part ? [part.from * length.value, part.to * length.value] : null)
  },
})
const goTo = (at: number) => sound.seek(at * length.value)
const skip = (seconds: number) => sound.seek(time.value + seconds)

const root = ref<HTMLElement | null>(null)
/** Opens a list as if it was pressed. Where the browser can't, the arrow keys go through it. */
function openList(name: string) {
  const list = root.value?.querySelector<HTMLSelectElement>(`[aria-label="${name}"]`)
  list?.focus()
  if (list && 'showPicker' in list) list.showPicker()
}

const KEYS = [
  { key: ' ', name: 'space', text: 'play', run: sound.toggle },
  { key: 'a', name: 'a', text: 'original / you', run: () => sound.hear(ear.value === 'you' ? 'original' : 'you') },
  { key: 'v', name: 'v', text: 'voice only', run: () => sound.solo(!alone.value) },
  { key: 'ArrowLeft', name: '←', text: '5 s back', run: () => skip(-5) },
  { key: 'ArrowRight', name: '→', text: '5 s on', run: () => skip(5) },
  { key: 't', name: 't', text: 'theme', run: () => openList('Theme') },
  { key: 'f', name: 'f', text: 'faces', run: () => openList('Typefaces') },
]
function onKey(e: KeyboardEvent) {
  const pressed = KEYS.find(({ key }) => key.toLowerCase() === e.key.toLowerCase())
  if (!pressed || taken(e)) return
  e.preventDefault()
  pressed.run()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  load(null)
})
watch(song, (now) => (document.title = now ? `${now.name} · meek` : 'meek'))
</script>

<template>
  <div ref="root" class="workbench" @click="letGo">
    <header>
      <h1><Logo is-named /></h1>
      <Select v-if="songs.length > 0" v-model="picked" label="Song" :items="names" />
      <template v-if="song">
        <span v-if="song.tempo !== null">{{ Math.round(song.tempo) }} bpm</span>
        <span class="transport">
          <Button :text="playing ? 'stop' : 'play'" kind="chosen" @click="sound.toggle()" />
          <span>{{ playing && loading ? 'loading' : running(time) }}</span>
        </span>
      </template>
      <span class="look">
        <Select v-model="theme" label="Theme" :items="CHOICES.themes" />
        <Select v-model="faces" label="Typefaces" :items="CHOICES.faces" />
      </span>
    </header>
    <div class="toolbar">
      <Words v-model="hears" label="hear" :items="CHOICES.ears" />
      <Words v-model="music" label="music" :items="CHOICES.music" />
      <Words v-model="dither" label="dither" :items="CHOICES.dithers" />
      <Words v-model="dots" label="dot size" :items="DOTS" />
      <a :href="today">today’s page</a>
    </div>
    <p v-if="oops" class="oops" role="alert">! {{ oops }}</p>
    <main v-if="song">
      <Pane class="big" :title="`close up: ${piece.name}`" is-full>
        <Plot :paint="closeUp" :label="about" :axis="times" :scale="LEVELS" :head="(head - piece.from) / wide" @seek="(at) => goTo(piece.from + at * wide)" />
      </Pane>
      <Pane title="song" is-full>
        <SongStrip v-model="repeats" :label="song.name" :items="parts" :voices="voices" :ear="ear" :head="head" @seek="goTo" />
      </Pane>
    </main>
    <p v-else-if="view.kind === 'loading'" role="status">loading</p>
    <p v-else-if="view.kind === 'empty'">No song yet. Add one on <a :href="today">today’s page</a>.</p>
    <p v-if="song && song.envelope.yours === null">Your vocal isn’t in this song yet. Drop it on <a :href="today">today’s page</a>.</p>
    <footer>
      <KeyHint v-for="{ key, name, text, run } in KEYS" :key="key" :name="name" :text="text" @click="run()" />
    </footer>
  </div>
</template>

<style scoped>
.workbench {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-10) var(--space-12) var(--space-6);
}
header,
.toolbar,
.transport,
.look,
footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4) var(--space-16);
}
.transport,
.look {
  gap: var(--space-8);
}
.look,
.toolbar a {
  margin-left: auto;
}
.toolbar {
  padding: 1px 0;
  border: solid var(--line);
  border-width: var(--edge) 0;
}
a {
  color: var(--ink);
  text-decoration: none;
  box-shadow: inset 0 calc(-1 * var(--edge)) 0 var(--line);
}
.oops {
  color: var(--you);
}
main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
}
.big {
  flex: 1;
}
footer {
  justify-content: flex-end;
  gap: 0 var(--space-8);
}
/* Without a keyboard they are of no use. */
@media (hover: none) {
  footer {
    display: none;
  }
}
</style>
