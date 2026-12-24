<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import star from '../../docs/logo/icon.svg'
import { api, readOnly } from './api'
import AddSong from './components/AddSong.vue'
import DarkRack from './components/DarkRack.vue'
import DropVocal from './components/DropVocal.vue'
import RackView from './components/RackView.vue'
import SheetDialog from './components/SheetDialog.vue'
import TimeStrip from './components/TimeStrip.vue'
import TransportBar from './components/TransportBar.vue'
import { letGo, taken } from './keys'
import { lost } from './sound'
import { createStudio } from './studio'
import type { Song, Source } from './types'

const studio = createStudio(api)
const { sound, session, rack } = studio
const { songs, selected, view, checks, refreshList, open, apply, runCheck } = session
const sheet = ref<'song' | 'vocal' | null>(null)
const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
const phase = computed(() => checks.value[selected.value ?? ''] ?? { kind: 'idle' as const })
const ready = computed(() => (rack.value.kind === 'ready' ? rack.value.rack : null))
const matched = computed(() => ready.value?.matched.value === true)
/** A song measured from files that have since moved can't be heard. */
const gone = computed(() => (['original', 'inst'] as const).find((name) => song.value?.audio[name].available === false))
const oops = computed(() => sound.error.value ?? ready.value?.error.value ?? (ready.value && gone.value ? lost(gone.value) : null))

const fromHash = () => {
  const m = /^#\/song\/(.+)$/.exec(location.hash)
  return m?.[1] ? decodeURIComponent(m[1]) : null
}

function select(name: string) {
  location.hash = `#/song/${encodeURIComponent(name)}`
}

const picked = computed({ get: () => selected.value ?? '', set: select })

async function created(added: Song) {
  sheet.value = null
  await refreshList()
  if (selected.value === added.name) apply(added)
  else select(added.name)
}

async function check(name: string, file: File, source: Source) {
  await runCheck(name, file, source)
  if (selected.value === name && checks.value[name]?.kind === 'done') sheet.value = null
}

function onHash() {
  void open(fromHash() ?? songs.value[0]?.name ?? null)
}

const KEYS: Record<string, () => void> = {
  ' ': () => void sound.toggle(),
  1: () => sound.hear('original'),
  2: () => sound.hear('you'),
  v: () => sound.solo(!sound.alone.value),
  ArrowLeft: () => sound.seek(sound.time.value - 5),
  ArrowRight: () => sound.seek(sound.time.value + 5),
}

function onKey(e: KeyboardEvent) {
  const action = KEYS[e.key]
  if (!action || !ready.value || sheet.value !== null || taken(e)) return
  e.preventDefault()
  action()
}

onMounted(async () => {
  window.addEventListener('hashchange', onHash)
  window.addEventListener('keydown', onKey)
  try {
    await refreshList()
    onHash()
  } catch (e) {
    session.fail(e)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHash)
  window.removeEventListener('keydown', onKey)
  studio.close()
})

watch(song, (s) => {
  document.title = s ? `${s.name} · meek` : 'meek'
})
</script>

<template>
  <div class="page" @click="letGo">
    <header class="top">
      <h1><img :src="star" alt="meek" /><span aria-hidden="true">meek</span></h1>
      <div class="song">
        <select v-if="songs.length > 0" v-model="picked" aria-label="Song">
          <option v-for="s in songs" :key="s.name" :value="s.name">{{ s.name }}</option>
        </select>
        <a v-if="readOnly" class="plain link" href="https://github.com/sweeneyngo/meek#readme">Get meek</a>
        <button v-else-if="songs.length > 0" type="button" class="plain" @click="sheet = 'song'">Add a song</button>
      </div>
      <TransportBar v-if="ready" class="center" :sound="sound" :matched="matched" />
      <div v-if="ready" class="end">
        <button type="button" class="plain" @click="ready.reset()">Reset</button>
        <button v-if="!readOnly" type="button" class="plain" @click="sheet = 'vocal'">New render</button>
      </div>
    </header>

    <p v-if="oops" class="oops" role="alert">{{ oops }}</p>
    <p v-if="view.kind === 'failed'" class="oops" role="alert">{{ view.message }}</p>
    <section v-else-if="view.kind === 'empty'" class="start">
      <DarkRack />
      <h2>Make your vocal sit like the original’s</h2>
      <button type="button" class="big" @click="sheet = 'song'">Add your first song</button>
    </section>
    <template v-else-if="song">
      <template v-if="ready">
        <TimeStrip :song="song" :sound="sound" :original="ready.original" :yours="ready.played.value.loud" :matched="matched" />
        <RackView :key="studio.taken.value" :rack="ready" :sound="sound" :song="song" @render="sheet = 'vocal'" />
      </template>
      <p v-else-if="rack.kind === 'opening'" class="wait" role="status">Working out your settings…</p>
      <section v-else class="start">
        <p v-if="rack.kind === 'failed'" class="oops" role="alert" :title="rack.message">Your last render can't be opened. Drop it once more.</p>
        <p v-else-if="song.check" class="oops">An older meek listened to this vocal. Drop it once more.</p>
        <DropVocal v-if="!readOnly" :key="song.name" :song="song" :phase="phase" @run="check" />
        <DarkRack />
      </section>
    </template>
    <p v-else class="wait" role="status">Loading…</p>
  </div>

  <AddSong v-if="sheet === 'song'" :existing="songs.map((s) => s.name)" @close="sheet = null" @created="created" />
  <SheetDialog v-if="sheet === 'vocal' && song" title="New render" :busy="phase.kind === 'uploading' || phase.kind === 'measuring'" @close="sheet = null">
    <DropVocal :key="song.name" :song="song" :phase="phase" @run="check" />
  </SheetDialog>
</template>

<style scoped>
.page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 24px 12px;
}
.top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 20px;
}
/* The star always shows, and the name wherever there is room for both. Without room it goes to a second line, out of sight. */
h1 {
  /* It takes the room that is left before the song does. */
  flex: 999 0 48px;
  display: flex;
  flex-wrap: wrap;
  column-gap: 10px;
  min-width: 0;
  max-width: max-content;
  height: 48px;
  /* Not hidden: finding "meek" in the page would scroll the name in and the star out. */
  overflow: clip;
  font: 700 40px/48px var(--title);
}
/* 16 dots, three pixels each. */
h1 img {
  width: 48px;
  height: 48px;
}
.song,
.end {
  display: flex;
  gap: 8px;
  min-width: 0;
}
.center {
  margin: 0 auto;
}
select {
  min-width: 0;
  max-width: 240px;
  min-height: 48px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: var(--paper);
  font-weight: 700;
}
.link {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}
.start {
  width: min(640px, 100%);
  margin: 6vh auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.start > .big {
  min-height: 90px;
}
.wait {
  margin: 20vh auto;
  font: 700 28px/1.1 var(--title);
}
@media (max-width: 900px) {
  .page {
    padding: 10px 10px 16px;
  }
  .top {
    gap: 8px;
  }
  .center {
    order: 1;
    width: 100%;
  }
}
/* On a phone: the song, then what you hear, then the rest. */
@media (max-width: 620px) {
  .song,
  .end {
    display: contents;
  }
  select {
    flex: 1 1 45%;
    max-width: none;
  }
  .song .plain,
  .end .plain {
    order: 2;
    flex: 1 1 auto;
    padding: 0 8px;
    justify-content: center;
  }
}
</style>
