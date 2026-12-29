<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AddPane from './AddPane.vue'
import { createAdding } from './adding'
import { followAddress, goToSong } from './address'
import { DEMO_ONLY, GUIDE, api, readOnly } from './api'
import { BLOCKS } from './blocks'
import { createCare } from './care'
import { commandsOf } from './commands'
import { goOn } from './covering'
import { createDawPage } from './daw-page'
import FinishedPane from './FinishedPane.vue'
import { createFinishing } from './finishing'
import { clock, running, stamp } from './format'
import { left, letGo, pointed, taken } from './keys'
import { IN_DAW, type LittlePane, type PaneName, WORK_NAMES, createLayouts, stacked, whereItWent } from './layouts'
import { keptDesk, keptForm, keptLeft } from './left'
import { createLine } from './line'
import LookPane from './LookPane.vue'
import MixerPane from './MixerPane.vue'
import { openOnPage } from './open-page'
import Button from './parts/Button.vue'
import Chain from './parts/Chain.vue'
import CommandLine from './parts/CommandLine.vue'
import Deck from './parts/Deck.vue'
import Editor from './parts/Editor.vue'
import KeyHint from './parts/KeyHint.vue'
import { keptLook } from './parts/kept'
import Layout from './parts/Layout.vue'
import Log from './parts/Log.vue'
import Logo from './parts/Logo.vue'
import Pane from './parts/Pane.vue'
import Path from './parts/Path.vue'
import Pipe from './parts/Pipe.vue'
import Plot from './parts/Plot.vue'
import Select from './parts/Select.vue'
import SongStrip from './parts/Song.vue'
import Readings from './parts/Readings.vue'
import { chainOf } from './parts/stamps'
import Top from './parts/Top.vue'
import { LEVELS, type Voices, momentsOf, voicesOf } from './parts/voices'
import Words from './parts/Words.vue'
import { createPhone } from './phone'
import './phone.css'
import PhonePane from './PhonePane.vue'
import { createRacks } from './racks'
import { readings } from './readings'
import { createReview } from './review'
import ReviewPane from './ReviewPane.vue'
import { createSession } from './session'
import { createSound, moved } from './sound'
import { createTakes } from './takes'
import TakesPane from './TakesPane.vue'
import { partsOf, pieceAt, piecesOf, timesOf, within } from './timeline'
import type { Song } from './types'
import { outdated } from './verdict'

const look = keptLook()
const sound = createSound()
const { ear, alone, time, loop, playing, loading } = sound
const { opened: rackOf, load: openRack, again: listenAgain } = createRacks((song) => api.rig(song), sound)

/** A song starts just before its first line. Its sound comes after the numbers that the words on the blocks are made from. */
function load(song: Song | null) {
  sound.load(song, openRack(song))
  if (song) sound.seek((song.phrases[0]?.[0] ?? 0) - 0.5)
}
const session = createSession(api, { load })
const songMoved = followAddress(session)
const { songs, selected, view } = session
const adding = createAdding({ api, session, goTo: (name) => goToSong(name, session), demo: readOnly ? DEMO_ONLY : undefined })
const care = createCare({ api, session, adding, sound, listen: listenAgain, moved: songMoved, goTo: (name) => goToSong(name, session), isMaking: () => finishing.isWaiting.value, demo: readOnly ? DEMO_ONLY : undefined })
const notes = computed(() => Object.fromEntries(adding.damaged.value.map(({ name }) => [name, 'damaged'])))
const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
const takes = createTakes(song)
const ready = computed(() => (rackOf.value.kind === 'ready' ? rackOf.value : null))
/** What needs the blocks has its place while they still open. If it came with them, all of the header would move under a press. */
const hasBlocks = computed(() => ready.value !== null || rackOf.value.kind === 'opening')
const wrongNow = computed(() => (view.value.kind === 'failed' ? view.value.message : (sound.error.value ?? ready.value?.rack.error.value ?? (song.value && moved(song.value)) ?? (ready.value && outdated(ready.value.rack.played.value.report)))))
/** What the server said no to was asked for last, so it comes first. */
const oops = computed(() => care.wrong.value || finishing.wrong.value || wrongNow.value)

const length = computed(() => song.value?.duration ?? 1)
const head = computed(() => time.value / length.value)
const parts = computed(() => (song.value ? partsOf(song.value) : []))
const pieces = computed(() => (song.value ? piecesOf(song.value) : []))
const piece = computed(() => pieceAt(head.value, pieces.value, loop.value !== null))
const wide = computed(() => piece.value.to - piece.value.from)
const times = computed(() => timesOf(piece.value, length.value))

const voices = computed(() => voicesOf(song.value?.envelope ?? { orig: [], yours: null }))
/** Whose voice you hear. Before the finished song it is yours too. */
const whose = computed<keyof Voices>(() => (ear.value === 'original' ? 'original' : 'you'))
const closeUp = computed(() => momentsOf(voices.value, piece.value, whose.value))
const about = computed(() => `How loud both voices are from ${clock(piece.value.from * length.value)} to ${clock(piece.value.to * length.value)}`)

/** Under this, there is one pane at a time. */
const wideEnough = matchMedia('(min-width: 1080px)')
const isNarrow = ref(!wideEnough.matches)
const turned = () => (isNarrow.value = !wideEnough.matches)
const layouts = createLayouts(isNarrow)
const isThere = (name: PaneName | LittlePane) => layouts.panes.value.includes(name)
const review = createReview(rackOf, computed(() => isThere('suggestions') && !adding.shown.value))

/** The same take, which meek has listened to once more. What you have set and the way back stay. */
function heardAgain(now: Song) {
  session.retell(now)
  void sound.renew(now)
  listenAgain(now)
}
/** Nobody has asked for it, so a phone shows all of it, like an answer. */
function tell(text: string) {
  phone.ask()
  line.said.value = { text, isWrong: false }
}
/** The finished take whose blocks you are at. */
const takeAtBlocks = () => (song.value?.finished && adding.shown.value === null ? (song.value.check?.time ?? null) : null)
const finishing = createFinishing({ api, view, opened: rackOf, adding, review, sound, heardAgain, retell: session.retell, left: keptLeft(), refreshList: session.refreshList, isBusy: () => line.typed.value !== null || (isNarrow.value && phone.isGoing()), wasAtBlocks: keptDesk(takeAtBlocks), tell, demo: readOnly ? DEMO_ONLY : undefined })

const daw = createDawPage()
/** Whatever can be pressed here is a command, and so is every key. */
const line = createLine(
  commandsOf({ adding, care, takes, finishing, songs, selected, view, sound, look, parts, daw, layouts, review, opened: rackOf, goTo: (name) => goToSong(name, session) }),
  care.stepping(() => ready.value?.undo.begin() ?? (() => undefined)),
)
const { act, control, keys } = line
/** What the form was at when the page was loaded anew, or closed the day before. It opens over the song, once that is known. */
const wasForm = readOnly ? null : keptForm(adding.atForm)
const known = watch(view, ({ kind }) => {
  if (kind === 'loading') return
  known()
  void goOn({ adding, finishing, selected, opened: rackOf }, wasForm)
}, { flush: 'sync' })
const opened = control('song')
const hear = control('hear')
const music = control('music')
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
const against = computed(() => (ready.value ? readings(ready.value.rack.counted.value) : []))
const matching = computed(() => ready.value?.rack.matching.value ?? null)
/** The two things to press for a song with a vocal, and which of them has your color: the one you go on with. Once the song is saved, neither has. While something lies over the blocks that has its own. Whatever it says, it stays the same button, and so keeps the keyboard. */
const buttons = computed(() => {
  const { isThere: canFinish, first, word, text, isSaved, isWaiting } = finishing
  const kindOf = (one: 'finish' | 'match'): 'main' | 'plain' => (first.value === one && !(canFinish.value && adding.shown.value) ? 'main' : 'plain')
  const match = { id: 'match', verb: 'match', first: first.value === 'match', bind: { text: matching.value ? 'stop' : 'match', kind: kindOf('match') } }
  const finish = { id: 'finish', verb: word.value, first: first.value === 'finish', bind: { text: text.value, kind: isSaved.value ? ('plain' as const) : kindOf('finish'), isWaiting: isWaiting.value } }
  return canFinish.value ? [match, finish] : [match]
})
/** Why a vocal that is there can't be mixed. */
const stale = computed(() => {
  if (rackOf.value.kind === 'failed') return 'Your vocal can’t be opened.'
  return rackOf.value.kind === 'none' && song.value?.check ? 'An older meek listened to this vocal.' : null
})
const phone = createPhone({ isNarrow, view, selected, layouts, adding, opened: rackOf, finishing, line, about: readOnly ? () => location.assign(GUIDE) : null })
const { at: place, isListed, room, isAnswer } = phone
/** Why a phone shows no chain, and what to do about it. */
const missing = computed(() => {
  if (stale.value !== null) return { text: `! ${stale.value}`, press: 'drop it once more' }
  return song.value?.envelope.yours === null ? { text: 'Your vocal isn’t in this song yet.', press: 'add it' } : null
})
const off = computed(() => against.value.filter(({ status }) => status === 'fix').length)
/** An answer stays until the next press beside it, or the next key. */
function hush({ target }: Event) {
  if (target instanceof Element && !target.closest('.docked')) phone.hush()
}
function onAnyKey(e: KeyboardEvent) {
  // Escape is for the list that is open, and not for what lies under it too.
  if (e.key === 'Escape' && isListed.value) {
    isListed.value = false
    e.preventDefault()
  }
  if (!e.repeat) hush(e)
}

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
/** What a pane can turn into. */
const kindsOf = () => (ready.value ? show.value.items : undefined)
const turnInto = (what: string, name: PaneName) => what !== name && act('show', `${what} for ${name}`)
/** The look is open where it has no panes to stand among: without blocks, or while something lies over them. Then it stands above that, which is also what shows how it looks. */
const isLookAbove = computed(() => !isNarrow.value && layouts.isLook.value && (!hasBlocks.value || adding.shown.value !== null))
/** The finished song has the whole screen, and no bars. */
const isFinished = computed(() => adding.shown.value === 'finished')
/** And so has the form for a new song. */
const isForm = adding.isForm
const isWhole = computed(() => isFinished.value || isForm.value)
/** What plays has nothing on the page to stop it by there. */
watch(isForm, (now) => now && playing.value && act('stop'))
/** How far the fader turns your take up. Before the blocks are here, as the song has it. */
const level = computed(() => {
  const rack = ready.value?.rack
  if (rack) return rack.out.value.has('level') ? 0 : rack.desk.value.level
  const fader = song.value?.finished?.chain.fader
  return fader?.kind === 'fader' ? fader.set.level : 0
})
/** With one block and nothing else, there is nothing to put a frame around. */
const isBare = computed(() => ready.value !== null && layouts.name.value === 'focus')
/** Where the chain isn't on the screen, the header has its blocks as small squares. */
const hasSquares = computed(() => !isThere('chain') && !isThere('pipe'))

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

/** A take that is opened comes into view with what was off in it. Where that is higher than its pane, its row comes first. */
function bringTake() {
  document.querySelectorAll('.takes [aria-pressed="true"]').forEach((row) => {
    row.parentElement?.scrollIntoView({ block: 'nearest' })
    row.scrollIntoView({ block: 'nearest' })
  })
}
// What was opened for it gets the focus a moment later, which scrolls too, so this comes after that.
watch(takes.looks, async () => {
  await nextTick()
  setTimeout(bringTake)
})

/** With no song there is nothing yet to play, hear or match. */
const isEmpty = computed(() => view.value.kind === 'empty')
/** The few keys that are worth a hint, in this order. The guide has them all. */
const HINTED = ['m', ' ', 'a', '[', ']', 'b', 'u', '/']
const isHinted = (key: string) => {
  if (isEmpty.value || isForm.value) return key === '/'
  if (isFinished.value) return ' a/'.includes(key)
  return ready.value !== null || !'bu'.includes(key)
}
const hints = computed(() => HINTED.filter(isHinted).flatMap((name) => keys.value.filter(({ key }) => key === name)))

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
  window.addEventListener('keydown', onAnyKey, true)
  window.addEventListener('pointerup', letUp)
  window.addEventListener('pointercancel', lost)
  wideEnough.addEventListener('change', turned)
  // On a phone nothing has moved.
  const went = isNarrow.value ? null : whereItWent()
  if (went !== null) line.said.value = { text: went, isWrong: false }
})
onBeforeUnmount(() => {
  wideEnough.removeEventListener('change', turned)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keydown', onAnyKey, true)
  window.removeEventListener('pointerup', letUp)
  window.removeEventListener('pointercancel', lost)
  load(null)
})
watch(song, (now) => (document.title = now ? `${now.name} · meek` : 'meek'))
</script>

<template>
  <!-- On a narrow screen this is a phone. Where a song or a vocal is added and the last line are the same ones for both, so turning a tablet loses no file that was picked. -->
  <div :class="isNarrow ? ['phone', { typing: line.typed.value !== null, answering: isAnswer }] : ['workbench', { filled: (song ? !adding.shown.value || isWhole : isForm) && !isLookAbove }]" :style="isNarrow ? room : undefined" @click.capture="letGo" @pointerdown.capture="hush" @pointerdown="pointed" @focusout="left">
    <Top v-if="isNarrow" v-bind="phone.top.value" v-model:open="isListed" @pick="phone.ask" @flip="act('bypass', openName)" @close="phone.close">
      <template v-if="ready && !adding.shown.value">
        <span class="off" :class="{ some: off > 0 }">{{ off }} off</span>
        <Button v-for="one in buttons.filter(({ first }) => first)" :key="one.id" v-bind="one.bind" @click="act(one.verb)" />
      </template>
    </Top>
    <header v-if="!isNarrow">
      <h1><Logo is-named /></h1>
      <p v-if="isEmpty && isForm && adding.tray.now.value.files.length === 0" class="tag">your cover, mixed like the original</p>
      <Select v-if="songs.length > 0 && !isWhole" v-bind="opened" :notes="notes" label="Song" />
      <template v-if="song && !isWhole">
        <span v-if="song.tempo !== null">{{ Math.round(song.tempo) }} bpm</span>
        <span class="transport">
          <Button :text="playing ? 'stop' : 'play'" kind="chosen" @click="act(playing ? 'stop' : 'play')" />
          <span>{{ playing && loading ? 'loading' : running(time) }}</span>
        </span>
      </template>
      <span v-if="ready && hasSquares && !isWhole" class="squares" role="group" aria-label="Your blocks">
        <button v-for="{ name, isOn } in chain" :key="name" type="button" :class="{ off: !isOn }" :title="name" :aria-label="`open ${name}`" :aria-current="openName === name" @click="act(name)"><span /></button>
      </span>
      <span class="look">
        <Button v-if="isFinished || (isForm && songs.length > 0 && !readOnly)" text="songs" @click="act('songs')" />
        <Button v-if="isFinished" text="new song" @click="act('new', 'song')" />
        <Words v-if="hasBlocks && layouts.isLook.value" :items="WORK_NAMES" :model-value="layout.modelValue" label="layout" @update:model-value="pickLayout" />
        <button type="button" :aria-pressed="layouts.isLook.value" @click="act('look')">look</button>
      </span>
    </header>
    <div v-if="!isNarrow && !isEmpty && !isWhole" class="toolbar">
      <Words v-bind="hear" label="hear" />
      <Words v-bind="music" label="music" />
      <a v-if="readOnly" class="aside" :href="GUIDE">Get meek</a>
      <template v-else>
        <Button class="aside" text="songs" @click="act('songs')" />
        <Button text="vocal" @click="act('vocal')" />
        <Button v-if="finishing.hasPane.value" text="finished" @click="act('finished')" />
      </template>
      <template v-if="hasBlocks && (matching || !adding.shown.value)">
        <Button v-for="{ id, verb, bind } in buttons" :key="id" class="match" v-bind="bind" @click="act(verb)" />
      </template>
    </div>
    <p v-if="oops" class="oops" role="alert">! {{ oops }}</p>
    <div v-if="isLookAbove" class="above">
      <Pane v-for="what in ['color', 'type'] as const" :key="what" :title="what" is-full><LookPane :what="what" :line="line" /></Pane>
    </div>
    <AddPane :adding="adding" :care="care" :takes="takes" :line="line" :is-free="finishing.isFree.value" :is-unsaved="finishing.isUnsaved.value" :is-touched="finishing.isTouched.value" :is-narrow="isNarrow">
      <FinishedPane v-if="song" :finishing="finishing" :line="line" :song="song" :take="takes.list.value.find(({ time: at }) => at === song?.check?.time)?.no" :level="level" :head="head" :ear="ear" :is-narrow="isNarrow" :is-playing="playing" :is-loading="loading" :is-alone="alone" @seek="goTo" />
    </AddPane>
    <!-- The one line that leads from the finished song to the blocks. -->
    <div v-if="isFinished && !isNarrow" class="way">
      <span>{{ finishing.refused.value ? 'your blocks' : 'how it is mixed' }}</span>
      <Path :items="phone.path.value.items" label="The chain" @update:model-value="(name) => act(name)" />
    </div>
    <main v-if="song && !isNarrow" v-show="!adding.shown.value" :class="{ bare: isBare }">
      <Layout :rows="rows" @pull="layouts.pull">
        <template #default="{ pane }">
          <Pane :data-pane="pane" :title="titleOf(pane)" :kinds="kindsOf()" :kind="pane" :is-bare="isBare" is-full @turn="(what) => turnInto(what, pane)">
            <template v-if="pane === 'chain'">
              <Chain v-if="ready" :items="chain" label="Your blocks" :model-value="openName" @update:model-value="(name) => act(name)" @flip="(name) => act('bypass', name)" />
              <p v-else-if="stale" class="oops note">! {{ stale }} <Button text="drop it once more" @click="act('vocal')" /></p>
              <p v-else class="note" role="status">listening to your vocal</p>
            </template>
            <Pipe v-else-if="pane === 'pipe'" :items="chain" label="Your blocks" :model-value="openName" @update:model-value="(name) => act(name)" />
            <div v-else-if="pane === 'block'" class="open" v-bind="editor?.hold.heard">
              <p v-if="editor?.forYou.value" class="for-you" role="status">{{ editor.forYou.value }}</p>
              <p v-if="editor?.leaves.value" class="for-you leaves" role="status">{{ editor.leaves.value }}</p>
              <Editor v-if="editor" v-bind="editor.block.value" />
              <!-- A narrow block has no room for what its name can do. -->
              <Button class="narrow" :text="matching?.only === ready?.rack.open.value ? 'stop' : `match ${openName}`" @click="act('match', openName)" />
            </div>
            <Readings v-else-if="pane === 'against the original'" :rows="against" />
            <ReviewPane v-else-if="pane === 'suggestions'" :review="review" :open="openName" @act="act" />
            <TakesPane v-else-if="pane === 'takes'" :takes="takes" @act="act" />
            <LookPane v-else-if="pane === 'color' || pane === 'type'" :what="pane" :line="line" />
            <Log v-else-if="pane === 'console'" :items="line.record.value" />
            <template v-else-if="pane === IN_DAW"><MixerPane v-if="ready" :rack="ready.rack" :view="daw" @act="act" @listen="songClock.seek" /></template>
            <SongStrip v-else-if="pane === 'song'" v-bind="repeat" :label="song.name" :items="parts" :voices="voices" :ear="whose" :head="head" @seek="goTo" />
            <Plot v-else :paint="closeUp" :label="about" :axis="times" :scale="LEVELS" :head="(head - piece.from) / wide" @seek="goInPiece" />
          </Pane>
        </template>
      </Layout>
    </main>
    <PhonePane
      v-else-if="(song || place === 'look') && !adding.shown.value"
      :at="place"
      :line="line"
      :opened="rackOf"
      :editor="editor"
      :against="against"
      :daw="daw"
      :song="song?.name ?? ''"
      :parts="parts"
      :voices="voices"
      :head="head"
      :missing="missing"
      @seek="goTo"
      @listen="songClock.seek"
    />
    <p v-else-if="view.kind === 'loading'" class="middle" role="status">loading</p>
    <p v-if="!isNarrow && song && song.envelope.yours === null && !song.damaged && !adding.shown.value">Your vocal isn’t in this song yet. <Button text="add it" @click="act('vocal')" /></p>
    <template v-if="isNarrow && song && !isForm">
      <Path v-bind="phone.path.value" label="The chain" @update:model-value="phone.follow" />
      <!-- The finished song has its own play, and all three to hear. -->
      <Deck
        v-if="!isFinished"
        :ear="whose"
        :text="playing ? 'stop' : 'play'"
        :clock="playing && loading ? 'loading' : running(time)"
        :voices="voices"
        :cuts="parts.slice(1).map(({ from }) => from)"
        :repeats="parts.find(({ name }) => name === repeat.modelValue)"
        :head="head"
        :is-open="place === 'song'"
        @play="act(playing ? 'stop' : 'play')"
        @open="place === 'song' ? phone.close() : act('show', 'song')"
        @update:ear="(to) => act('hear', to)"
      />
    </template>
    <CommandLine class="bottom" :line="line" is-docked>
      <template v-if="!isNarrow">
        <KeyHint v-for="{ key, name, text, press } in hints" :key="key" class="keyhint" :class="{ seldom: '[]b'.includes(key) }" :name="name" :text="text" @click="press()" />
      </template>
    </CommandLine>
    <!-- Two of them, so that a press that closes the line never lands on the other. -->
    <Button v-if="isNarrow && line.typed.value !== null" class="beside" kind="bare" text="close" @click="line.close()" />
    <Button v-else-if="isNarrow && ready && !isForm" class="beside" kind="bare" text="undo" @click="act('undo')" />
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
.aside {
  margin-left: auto;
}
/* A word like those beside it, white while it is open. */
.look > button {
  height: var(--control);
  padding: 0 var(--space-8);
  color: var(--dim);
}
.look > [aria-pressed='true'] {
  background: var(--ink);
  color: var(--bg);
}
/* What meek is for, for somebody who has never seen it. */
.tag {
  font-size: 1.5em;
  line-height: 28px;
}
.above {
  flex: none;
  display: flex;
  gap: var(--space-8);
}
/* So wide that both are about as high. */
.above > * {
  flex: 5 1 0;
}
.above > :last-child {
  flex-grow: 7;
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
.way {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-16);
}
.way > span {
  color: var(--dim);
}
.way > .path {
  flex: 0 1 520px;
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
/* It is as wide as `match` when it says stop. */
.match {
  min-width: 64px;
}
/* Only the open block. Where a song or a vocal is added, the page grows with what is in there. */
[data-pane] .open {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  container-type: size;
}
/* A line of its own: beside the picture, words go away first where there is little room. */
.for-you {
  flex: none;
  padding: var(--space-6) var(--space-10) 0;
  color: var(--you);
}
/* Nothing here is for anyone to do. */
.leaves {
  color: var(--dim);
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
/* From here on the editor shows the block's name, with `match` under it. */
@container (min-width: 451px) {
  .narrow {
    display: none;
  }
}
/* Below a line of advice the picture takes what the knobs leave, so that every number stays in view. */
.for-you ~ :deep(.editor) {
  padding-top: var(--space-6);
}
.for-you ~ :deep(.editor .top) {
  flex-basis: 64px;
}
.for-you ~ :deep(.editor :is(.plot, .info)) {
  min-height: 64px;
}
@container (max-height: 270px) {
  .for-you ~ :deep(.editor .about) {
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
/* The panes fill the screen, and what has no room in one scrolls inside it. In a lower window all of it scrolls, and so it does with the look above a song without blocks. */
.filled {
  height: max(100dvh, 640px);
}
.filled main {
  min-height: 0;
}
/* Also each pane in it, but no button that is called bare. */
:is(main, section).bare {
  padding: 0 7%;
}
/* The rows are lower here than these would be by themselves. */
[data-pane] :deep(.wave),
[data-pane='close up'] :deep(.plot) {
  min-height: 0;
}
/* With the names of the layouts beside `look`, all of it then still fits in one line. */
@media (max-width: 1200px) {
  .look :deep(.label) {
    display: none;
  }
  .squares span {
    width: 14px;
  }
}
/* So low that the numbers beside the close up would cover all of it. */
@media (max-height: 720px) {
  [data-pane='close up'] :deep(.mark) {
    display: none;
  }
}
.bottom {
  padding-bottom: calc(var(--space-6) + env(safe-area-inset-bottom, 0px));
}
/* With all of them in a small window, an answer of a few words takes a second line, and every pane above it moves. */
@media (max-width: 1300px) {
  .seldom {
    display: none;
  }
}
/* Without a keyboard they are of no use. */
@media (hover: none) {
  .keyhint {
    display: none;
  }
}
/* Whatever the keyboard gets to stops above the line. The line itself is always there, and the page stays where it is. */
.workbench > :not(.bottom) :deep(:focus) {
  scroll-margin-bottom: 72px;
}
/* A pane of takes scrolls by itself, above the line. It is so low that with the room for the line a row would lose its own top. */
.filled [data-pane] :deep(.takes :focus) {
  scroll-margin-bottom: 0;
}
</style>
