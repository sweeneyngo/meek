<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, readOnly } from './api'
import AddSong from './components/AddSong.vue'
import CheckCard from './components/CheckCard.vue'
import Icon from './components/Icon.vue'
import MeasureCard from './components/MeasureCard.vue'
import PlayerCard from './components/PlayerCard.vue'
import RecipeCard from './components/RecipeCard.vue'
import SectionsCard from './components/SectionsCard.vue'
import SongList from './components/SongList.vue'
import { SOURCES, usePlayer } from './player'
import { createSession } from './session'
import type { Song } from './types'

const player = usePlayer()
const session = createSession(api, player)
const { songs, selected, view, checks, refreshList, open, apply, runCheck } = session
const adding = ref(false)

const fromHash = () => {
  const m = /^#\/song\/(.+)$/.exec(location.hash)
  return m?.[1] ? decodeURIComponent(m[1]) : null
}

function select(name: string) {
  location.hash = `#/song/${encodeURIComponent(name)}`
}

async function created(song: Song) {
  adding.value = false
  await refreshList()
  if (selected.value === song.name) apply(song)
  else select(song.name)
}

function onHash() {
  void open(fromHash() ?? songs.value[0]?.name ?? null)
}

const KEYS: Record<string, () => unknown> = {
  ' ': () => player.toggle(),
  ArrowLeft: () => player.seek(player.time.value - 5),
  ArrowRight: () => player.seek(player.time.value + 5),
  ...Object.fromEntries(SOURCES.map((s, i) => [String(i + 1), () => player.use(s.name)])),
}

function onKey(e: KeyboardEvent) {
  const action = KEYS[e.key]
  const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, button, [role="radio"], summary') !== null
  if (!action || adding.value || typing || e.metaKey || e.ctrlKey || e.altKey) return
  e.preventDefault()
  void action()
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
  player.load(null)
})

watch(
  () => view.value.kind,
  (kind) => {
    document.title = kind === 'song' && selected.value ? `${selected.value} · meek` : 'meek'
  },
)
</script>

<template>
  <div class="top">
    <span class="brand"><Icon name="wave" :size="24" /> meek</span>
    <span class="muted">How your vocal sits against the original release</span>
  </div>
  <div class="layout">
    <aside>
      <SongList :songs="songs" :selected="selected" :can-add="!readOnly" @select="select" @add="adding = true" />
    </aside>
    <main>
      <section v-if="view.kind === 'empty'" class="card hero">
        <header>
          <h2>Measure your first original</h2>
          <p>Three steps, once per song.</p>
        </header>
        <div class="body">
          <ol class="how">
            <li><strong>Add the song.</strong> Drop the original release and the off-vocal you mix on. meek separates the vocal and measures how it sits.</li>
            <li><strong>Render your mix.</strong> From REAPER, render your vocal bus or your whole mix from the start of the off-vocal.</li>
            <li><strong>Drop it in.</strong> meek lists what to change: level, EQ, compression, reverb, delay and per-phrase rides.</li>
          </ol>
        </div>
        <footer>
          <button class="btn primary" type="button" @click="adding = true"><Icon name="plus" /> Add a song</button>
        </footer>
      </section>
      <p v-else-if="view.kind === 'failed'" class="banner bad"><Icon name="alert" /> <span>{{ view.message }}</span></p>
      <p v-else-if="view.kind === 'loading'" class="muted loading">Loading…</p>
      <template v-else>
        <PlayerCard :song="view.song" :player="player" />
        <div class="pair">
          <RecipeCard v-if="view.song.report" :report="view.song.report" @listen="player.playFrom" />
          <section v-else class="card">
            <header><h2>What to change</h2></header>
            <div class="body">
              <p class="banner warn">
                <Icon name="help" />
                <span>The original is measured. Drop a render in "Check your mix" to see what to change.</span>
              </p>
            </div>
          </section>
          <section v-if="readOnly" class="card">
            <header><h2>Check your mix</h2></header>
            <div class="body">
              <p class="banner warn">
                <Icon name="help" />
                <span>This is a demo song. To check your own mix, run meek on your computer.</span>
              </p>
            </div>
            <footer>
              <a class="btn primary" href="https://github.com/sweeneyngo/meek#readme"><Icon name="plus" /> Get meek</a>
            </footer>
          </section>
          <CheckCard
            v-else
            :key="view.song.name"
            :song="view.song"
            :phase="checks[view.song.name] ?? { kind: 'idle' }"
            @run="runCheck"
          />
        </div>
        <MeasureCard v-if="view.song.report" :report="view.song.report" />
        <SectionsCard v-if="view.song.report" :sections="view.song.report.sections" @listen="player.playFrom" />
      </template>
    </main>
  </div>
  <AddSong v-if="adding" :existing="songs.map((s) => s.name)" @close="adding = false" @created="created" />
</template>

<style scoped>
.top {
  display: flex;
  align-items: baseline;
  gap: 14px;
  padding: 16px 24px 4px;
  flex-wrap: wrap;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 22px;
  font-weight: 800;
  align-self: center;
}
.layout {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 20px;
  padding: 16px 24px 40px;
  max-width: 1440px;
  margin: 0 auto;
  align-items: start;
}
aside {
  position: sticky;
  top: 16px;
}
main {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}
.pair {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 20px;
  align-items: start;
}
.how {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.loading {
  padding: 24px;
}
@media (max-width: 1100px) {
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 800px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
    padding: 12px;
  }
  aside {
    position: static;
  }
}
</style>
