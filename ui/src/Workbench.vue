<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { addressOf, followAddress, goToSong } from './address'
import { api } from './api'
import { commandsOf } from './commands'
import { clock, running, stamp } from './format'
import { left, letGo, pointed, taken } from './keys'
import { createLine } from './line'
import Button from './parts/Button.vue'
import CommandLine from './parts/CommandLine.vue'
import KeyHint from './parts/KeyHint.vue'
import { keptLook } from './parts/kept'
import Logo from './parts/Logo.vue'
import Pane from './parts/Pane.vue'
import Plot from './parts/Plot.vue'
import Select from './parts/Select.vue'
import SongStrip from './parts/Song.vue'
import { LEVELS, momentsOf, voicesOf } from './parts/voices'
import Words from './parts/Words.vue'
import { createSession } from './session'
import { createSound, moved } from './sound'
import { partsOf, pieceAt, piecesOf, timesOf, within } from './timeline'
import type { Song } from './types'

const look = keptLook()
const sound = createSound()
const { ear, time, loop, playing, loading } = sound

/** A song starts just before its first line. */
function load(song: Song | null) {
  sound.load(song)
  if (song) sound.seek((song.phrases[0]?.[0] ?? 0) - 0.5)
}
const session = createSession(api, { load })
followAddress(session)
const { songs, selected, view } = session
const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
const oops = computed(() => (view.value.kind === 'failed' ? view.value.message : (sound.error.value ?? (song.value && moved(song.value)))))
/** Adding a song, the knobs and everything else that isn't here yet. */
const today = computed(() => `./${selected.value === null ? '' : addressOf(selected.value)}`)

const length = computed(() => song.value?.duration ?? 1)
const head = computed(() => time.value / length.value)
const parts = computed(() => (song.value ? partsOf(song.value) : []))
const pieces = computed(() => (song.value ? piecesOf(song.value) : []))
const piece = computed(() => pieceAt(head.value, pieces.value, loop.value !== null))
const wide = computed(() => piece.value.to - piece.value.from)
const times = computed(() => timesOf(piece.value, length.value))

const voices = computed(() => voicesOf(song.value?.envelope ?? { orig: [], yours: null }))
const closeUp = computed(() => momentsOf(voices.value, piece.value, ear.value))
const about = computed(() => `How loud both voices are from ${clock(piece.value.from * length.value)} to ${clock(piece.value.to * length.value)}`)

/** Whatever can be pressed here is a command, and so is every key. */
const line = createLine(commandsOf({ songs, selected, view, sound, look, parts, goTo: (name) => goToSong(name, session), leave: () => location.assign(today.value) }))
const { act, control, keys } = line
const opened = control('song')
const theme = control('theme')
const font = control('font')
const hear = control('hear')
const music = control('music')
const dither = control('dither')
const dots = control('dots')
const repeat = control('repeat')

const goTo = (at: number) => act('go', stamp(within(at * length.value, [0, length.value])))
/** A drag in the close-up stays in the piece it started in. */
let held = piece.value
function goInPiece(at: number, isNew: boolean) {
  if (isNew) held = piece.value
  const [from, to] = [held.from * length.value, held.to * length.value]
  act('go', stamp(within(from + at * (to - from), [from, to])))
}

function onKey(e: KeyboardEvent) {
  const found = keys.value.find(({ key }) => key.toLowerCase() === e.key.toLowerCase())
  if (!found || taken(e)) return
  e.preventDefault()
  found.press()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  load(null)
})
watch(song, (now) => (document.title = now ? `${now.name} · meek` : 'meek'))
</script>

<template>
  <div class="workbench" @click.capture="letGo" @pointerdown="pointed" @focusout="left">
    <header>
      <h1><Logo is-named /></h1>
      <Select v-if="songs.length > 0" v-bind="opened" label="Song" />
      <template v-if="song">
        <span v-if="song.tempo !== null">{{ Math.round(song.tempo) }} bpm</span>
        <span class="transport">
          <Button :text="playing ? 'stop' : 'play'" kind="chosen" @click="act(playing ? 'stop' : 'play')" />
          <span>{{ playing && loading ? 'loading' : running(time) }}</span>
        </span>
      </template>
      <span class="look">
        <Select v-bind="theme" label="Theme" />
        <Select v-bind="font" label="Typefaces" />
      </span>
    </header>
    <div class="toolbar">
      <Words v-bind="hear" label="hear" />
      <Words v-bind="music" label="music" />
      <Words v-bind="dither" label="dither" />
      <Words v-bind="dots" label="dot size" />
      <a :href="today" @click.exact.prevent="act('today')">today’s page</a>
    </div>
    <p v-if="oops" class="oops" role="alert">! {{ oops }}</p>
    <main v-if="song">
      <Pane class="big" :title="`close up: ${piece.name}`" is-full>
        <Plot :paint="closeUp" :label="about" :axis="times" :scale="LEVELS" :head="(head - piece.from) / wide" @seek="goInPiece" />
      </Pane>
      <Pane title="song" is-full>
        <SongStrip v-bind="repeat" :label="song.name" :items="parts" :voices="voices" :ear="ear" :head="head" @seek="goTo" />
      </Pane>
    </main>
    <p v-else-if="view.kind === 'loading'" role="status">loading</p>
    <p v-else-if="view.kind === 'empty'">No song yet. Add one on <a :href="today" @click.exact.prevent="act('today')">today’s page</a>.</p>
    <p v-if="song && song.envelope.yours === null">Your vocal isn’t in this song yet. Drop it on <a :href="today" @click.exact.prevent="act('today')">today’s page</a>.</p>
    <CommandLine class="bottom" :line="line" is-docked>
      <KeyHint v-for="{ key, name, text, press } in keys" :key="key" class="keyhint" :name="name" :text="text" @click="press()" />
    </CommandLine>
  </div>
</template>

<style scoped>
.workbench {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-10) var(--space-12) 0;
}
header,
.toolbar,
.transport,
.look {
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
.bottom {
  padding-bottom: var(--space-6);
}
/* Without a keyboard they are of no use, and on a narrow screen the line needs the room. */
@media (hover: none), (max-width: 560px) {
  .keyhint {
    display: none;
  }
}
/* Whatever the keyboard gets to stops above the line. The line itself is always there, and the page stays where it is. */
.workbench > :not(.bottom) :deep(:focus) {
  scroll-margin-bottom: 72px;
}
</style>
