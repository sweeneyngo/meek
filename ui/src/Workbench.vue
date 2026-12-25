<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AddPane from './AddPane.vue'
import { createAdding } from './adding'
import { addressOf, followAddress, goToSong } from './address'
import { DEMO_ONLY, api, readOnly } from './api'
import { BLOCKS } from './blocks'
import { commandsOf } from './commands'
import { createDawPage } from './daw-page'
import { clock, running, stamp } from './format'
import { left, letGo, pointed, taken } from './keys'
import { IN_DAW, type PaneName, createLayouts, stacked } from './layouts'
import { createLine } from './line'
import MixerPane from './MixerPane.vue'
import { openOnPage } from './open-page'
import Button from './parts/Button.vue'
import Chain from './parts/Chain.vue'
import CommandLine from './parts/CommandLine.vue'
import Editor from './parts/Editor.vue'
import KeyHint from './parts/KeyHint.vue'
import { keptLook } from './parts/kept'
import Layout from './parts/Layout.vue'
import Log from './parts/Log.vue'
import Logo from './parts/Logo.vue'
import Pane from './parts/Pane.vue'
import Pipe from './parts/Pipe.vue'
import Plot from './parts/Plot.vue'
import Select from './parts/Select.vue'
import SongStrip from './parts/Song.vue'
import Readings from './parts/Readings.vue'
import { chainOf } from './parts/stamps'
import Steps from './parts/Steps.vue'
import { LEVELS, momentsOf, voicesOf } from './parts/voices'
import Words from './parts/Words.vue'
import { createRacks } from './racks'
import { readings } from './readings'
import { createReview } from './review'
import ReviewPane from './ReviewPane.vue'
import { createSession } from './session'
import { createSound, moved } from './sound'
import { partsOf, pieceAt, piecesOf, timesOf, within } from './timeline'
import type { Song } from './types'
import { outdated } from './verdict'

const look = keptLook()
const sound = createSound()
const { ear, time, loop, playing, loading } = sound
const { opened: rackOf, load: openRack } = createRacks((song) => api.rig(song), sound)

/** A song starts just before its first line. */
function load(song: Song | null) {
  sound.load(song)
  if (song) sound.seek((song.phrases[0]?.[0] ?? 0) - 0.5)
  openRack(song)
}
const session = createSession(api, { load })
followAddress(session)
const { songs, selected, view } = session
const adding = createAdding({ api, session, goTo: (name) => goToSong(name, session), demo: readOnly ? DEMO_ONLY : undefined })
const notes = computed(() => Object.fromEntries(adding.damaged.value.map(({ name }) => [name, 'damaged'])))
const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
const ready = computed(() => (rackOf.value.kind === 'ready' ? rackOf.value : null))
const oops = computed(() => (view.value.kind === 'failed' ? view.value.message : (sound.error.value ?? ready.value?.rack.error.value ?? (song.value && moved(song.value)) ?? (ready.value && outdated(ready.value.rack.played.value.report)))))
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

/** Under this, there is one column, and the chain runs from top to bottom. */
const wideEnough = matchMedia('(min-width: 1080px)')
const isNarrow = ref(!wideEnough.matches)
const turned = () => (isNarrow.value = !wideEnough.matches)
const layouts = createLayouts(isNarrow)
const isThere = (name: PaneName) => layouts.panes.value.includes(name)
const review = createReview(rackOf, computed(() => isThere('suggestions') && !adding.shown.value))

const daw = createDawPage()
/** Whatever can be pressed here is a command, and so is every key. */
const line = createLine(
  commandsOf({ adding, songs, selected, view, sound, look, parts, daw, layouts, review, opened: rackOf, goTo: (name) => goToSong(name, session), leave: () => location.assign(today.value) }),
  () => ready.value?.undo.begin() ?? (() => undefined),
)
const { act, control, keys } = line
const opened = control('song')
const theme = control('theme')
const font = control('font')
const hear = control('hear')
const music = control('music')
const dither = control('dither')
const dots = control('dots')
const repeat = control('repeat')
const layout = control('layout')
/** The one that is open stays as it was arranged. Only typing its name puts it back to how it comes. */
const pickLayout = (to: string) => to !== layouts.name.value && act('layout', to)
const show = control('show')

const chain = computed(() => (ready.value ? chainOf(ready.value.rack) : []))
const openName = computed(() => (ready.value ? BLOCKS[ready.value.rack.open.value].name : undefined))
/** A press in a block's picture goes there in the song, and writes where. */
const songClock = { time: () => time.value, seek: (t: number) => act('go', stamp(within(t, [0, length.value]))) }
/** A pane has the blocks' place. Nothing turns behind it, and what was held is let go of. */
const isCovered = () => adding.shown.value !== null
const editor = computed(() => (ready.value ? openOnPage(ready.value, line, { ...songClock, isCovered }) : null))
/** A block that has gone from the screen never hears of the key or the finger that comes up. */
watch([adding.shown, layouts.panes], () => (isCovered() || !isThere('block')) && editor.value?.hold.end())
const letUp = (e: PointerEvent) => editor.value?.hold.up(e)
const lost = (e: PointerEvent) => editor.value?.hold.lost(e)
const against = computed(() => (ready.value ? readings(ready.value.rack.played.value.report) : []))
const matching = computed(() => ready.value?.rack.matching.value ?? null)
/** Why a vocal that is there can't be mixed. */
const stale = computed(() => {
  if (rackOf.value.kind === 'failed') return 'Your vocal can’t be opened.'
  return rackOf.value.kind === 'none' && song.value?.check ? 'An older meek listened to this vocal.' : null
})

/** Where everything stands. Without blocks there is only the song, and what to do about the vocal. */
const rows = computed(() => {
  if (ready.value) return layouts.rows.value
  // The rest comes with the chain. Otherwise all of it would jump away from under a thumb once meek has listened.
  if (rackOf.value.kind === 'opening') return stacked(['chain'])
  return stacked(stale.value === null ? ['close up', 'song'] : ['chain', 'close up', 'song'])
})
/** A block is called by its name, and the close up says which part it shows. */
function titleOf(name: PaneName): string {
  if (name === 'close up') return `close up: ${piece.value.name}`
  return name === 'block' ? (openName.value ?? name) : name
}
/** What a pane can turn into. On a narrow screen only one of them can. */
const kindsOf = (name: PaneName) => (ready.value && (!isNarrow.value || show.value.items.includes(name)) ? show.value.items : undefined)
const turnInto = (what: string, name: PaneName) => what !== name && act('show', isNarrow.value ? what : `${what} for ${name}`)
/** With one block and nothing else, there is nothing to put a frame around. */
const isBare = computed(() => ready.value !== null && !isNarrow.value && layouts.name.value === 'focus')
/** Where the chain isn't on the screen, the header has its blocks as small squares. */
const hasSquares = computed(() => !isNarrow.value && !isThere('chain') && !isThere('pipe'))

/** Every control inside a pane that is read the same. Two bands have the same ones. */
const controlsLike = (pane: string, one: Element) =>
  [...document.querySelectorAll<HTMLElement>(`[data-pane="${pane}"] :is(button, select, [tabindex="0"])`)].filter((other) => other.tagName === one.tagName && other.ariaLabel === one.ariaLabel && other.className === one.className)
/** A pane that moves is drawn anew. The control that had the keyboard has it again after that. */
watch(layouts.rows, async () => {
  const active = document.activeElement
  const pane = active?.closest<HTMLElement>('[data-pane]')?.dataset['pane']
  if (!active || pane === undefined) return
  const at = controlsLike(pane, active).findIndex((one) => one === active)
  await nextTick()
  if (document.activeElement === document.body) controlsLike(pane, active)[at]?.focus({ preventScroll: true })
})

/** On a narrow screen a pane can be far from where it was asked for, so this goes there too. */
async function goToPane(name: PaneName, block: ScrollLogicalPosition) {
  await nextTick()
  if (isNarrow.value) document.querySelector(`[data-pane="${name}"]`)?.scrollIntoView({ block })
}
function openBlock(name: string) {
  act(name)
  void goToPane('block', 'nearest')
}
function showInDaw() {
  act('show', IN_DAW)
  void goToPane(IN_DAW, 'start')
}

/** The few keys that are worth a hint, in this order. The guide has them all. */
const HINTED = ['m', ' ', 'a', '[', ']', 'b', 'u', 't', '/']
const hints = computed(() => HINTED.filter((key) => ready.value || !'bu'.includes(key)).flatMap((name) => keys.value.filter(({ key }) => key === name)))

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
  // Held down, only an arrow goes on. Undo would run back to the start.
  if (!e.repeat || e.key.startsWith('Arrow')) found.press()
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerup', letUp)
  window.addEventListener('pointercancel', lost)
  wideEnough.addEventListener('change', turned)
})
onBeforeUnmount(() => {
  wideEnough.removeEventListener('change', turned)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerup', letUp)
  window.removeEventListener('pointercancel', lost)
  load(null)
})
watch(song, (now) => (document.title = now ? `${now.name} · meek` : 'meek'))
</script>

<template>
  <div class="workbench" :class="{ filled: song && !isNarrow && !adding.shown.value }" @click.capture="letGo" @pointerdown="pointed" @focusout="left">
    <header>
      <h1><Logo is-named /></h1>
      <Select v-if="songs.length > 0" v-bind="opened" :notes="notes" label="Song" />
      <template v-if="song">
        <span v-if="song.tempo !== null">{{ Math.round(song.tempo) }} bpm</span>
        <span class="transport">
          <Button :text="playing ? 'stop' : 'play'" kind="chosen" @click="act(playing ? 'stop' : 'play')" />
          <span>{{ playing && loading ? 'loading' : running(time) }}</span>
        </span>
      </template>
      <span v-if="ready && hasSquares" class="squares" role="group" aria-label="Your blocks">
        <button v-for="{ name, isOn } in chain" :key="name" type="button" :class="{ off: !isOn }" :title="name" :aria-label="`open ${name}`" :aria-current="openName === name" @click="act(name)"><span /></button>
      </span>
      <span class="look">
        <Words v-if="ready && !isNarrow" :items="layout.items" :model-value="layout.modelValue" label="layout" @update:model-value="pickLayout" />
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
      <a v-if="readOnly" href="https://github.com/sweeneyngo/meek#readme">Get meek</a>
      <template v-else>
        <Button class="thumb" text="songs" @click="act('songs')" />
        <Button class="thumb" text="vocal" @click="act('vocal')" />
      </template>
      <Button v-if="ready && (matching || !adding.shown.value)" class="match thumb" :text="matching ? 'stop' : 'match'" kind="main" @click="act('match')" />
    </div>
    <p v-if="oops" class="oops" role="alert">! {{ oops }}</p>
    <AddPane :adding="adding" :line="line" />
    <main v-if="song" v-show="!adding.shown.value" :class="{ bare: isBare }">
      <Layout :rows="rows" :is-column="isNarrow" @pull="layouts.pull">
        <template #default="{ pane }">
          <Pane :data-pane="pane" :title="titleOf(pane)" :kinds="kindsOf(pane)" :kind="pane" :is-bare="isBare" is-full @turn="(what) => turnInto(what, pane)">
            <template v-if="pane === 'chain'">
              <component :is="isNarrow ? Steps : Chain" v-if="ready" :items="chain" label="Your blocks" :model-value="openName" @update:model-value="openBlock" @flip="(name: string) => act('bypass', name)" />
              <p v-else-if="stale" class="oops note">! {{ stale }} <Button class="thumb" text="drop it once more" @click="act('vocal')" /></p>
              <p v-else class="note" role="status">listening to your vocal</p>
              <Button v-if="ready && isNarrow" class="thumb to-daw" :text="IN_DAW" @click="showInDaw" />
            </template>
            <Pipe v-else-if="pane === 'pipe'" :items="chain" label="Your blocks" :model-value="openName" @update:model-value="openBlock" />
            <div v-else-if="pane === 'block'" class="open" v-bind="editor?.hold.heard">
              <Editor v-if="editor" v-bind="editor.block.value" />
              <!-- A narrow block has no room for what its name can do, and a phone has no keys. -->
              <Button class="thumb narrow" :text="matching?.only === ready?.rack.open.value ? 'stop' : `match ${openName}`" @click="act('match', openName)" />
            </div>
            <Readings v-else-if="pane === 'against the original'" :rows="against" />
            <ReviewPane v-else-if="pane === 'suggestions'" :review="review" :open="openName" @act="act" />
            <Log v-else-if="pane === 'console'" :items="line.record.value" />
            <template v-else-if="pane === IN_DAW"><MixerPane v-if="ready" :rack="ready.rack" :view="daw" @act="act" @listen="songClock.seek" /></template>
            <SongStrip v-else-if="pane === 'song'" v-bind="repeat" :label="song.name" :items="parts" :voices="voices" :ear="ear" :head="head" @seek="goTo" />
            <Plot v-else :paint="closeUp" :label="about" :axis="times" :scale="LEVELS" :head="(head - piece.from) / wide" @seek="goInPiece" />
          </Pane>
        </template>
      </Layout>
    </main>
    <p v-else-if="view.kind === 'loading'" role="status">loading</p>
    <p v-if="song && song.envelope.yours === null && !song.damaged && !adding.shown.value">Your vocal isn’t in this song yet. <Button class="thumb" text="add it" @click="act('vocal')" /></p>
    <CommandLine class="bottom" :line="line" is-docked>
      <KeyHint v-for="{ key, name, text, press } in hints" :key="key" class="keyhint" :name="name" :text="text" @click="press()" />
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
/* Only the first link is pushed to the end. */
.toolbar a ~ a {
  margin-left: 0;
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
.note {
  padding: var(--space-10);
}
[data-pane] {
  scroll-margin-bottom: 72px;
}
/* It is as wide as `match` when it says stop. */
.match {
  min-width: 64px;
}
.open {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  container-type: inline-size;
}
/* One square for each block, white for the open one and empty for one that is off. */
.squares {
  display: flex;
}
.squares button {
  height: var(--control);
  padding: 0 3px;
}
.squares span {
  display: block;
  width: 20px;
  height: 10px;
  border: var(--edge) solid var(--bar);
  background: var(--bar);
}
.squares .off span {
  background: none;
}
.squares [aria-current='true'] span {
  border-color: var(--ink);
}
.squares [aria-current='true']:not(.off) span {
  background: var(--ink);
}
/* Drawn as high as any button, with room for a thumb around it. */
.thumb {
  position: relative;
  margin: 8px 0;
}
.thumb::after {
  content: '';
  position: absolute;
  inset: calc(50% - 22px) 0;
}
.narrow,
.to-daw {
  margin-inline: var(--space-10);
}
/* From here on the editor shows the block's name, with `match` under it. */
@container (min-width: 451px) {
  .narrow {
    display: none;
  }
}
/* In a low pane the picture gives up its room to the knobs. */
@container (max-height: 300px) {
  .open :deep(.top) {
    flex-basis: 92px;
  }
  .open :deep(.plot),
  .open :deep(.info) {
    min-height: 92px;
  }
  /* What the block is for has no room beside its actions. */
  .open :deep(.info .text) {
    display: none;
  }
}
@media (min-width: 1080px) {
  /* The panes fill the screen, and what has no room in one scrolls inside it. In a lower window all of it scrolls. */
  .filled {
    height: max(100dvh, 640px);
  }
  .filled main {
    min-height: 0;
  }
  .bare {
    padding: 0 7%;
  }
  .open {
    container-type: size;
  }
  .thumb {
    margin: 0;
  }
  .thumb::after {
    content: none;
  }
  /* The rows are lower here than these would be by themselves. */
  [data-pane] :deep(.wave),
  [data-pane='close up'] :deep(.plot) {
    min-height: 0;
  }
}
/* The squares and the names of the layouts then still fit in one line. */
@media (max-width: 1200px) {
  .look :deep(.label) {
    display: none;
  }
  .squares span {
    width: 14px;
  }
}
/* So low that the numbers beside the close up would cover all of it. */
@media (min-width: 1080px) and (max-height: 720px) {
  [data-pane='close up'] :deep(.mark) {
    display: none;
  }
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
