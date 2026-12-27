<script lang="ts">
import { wrongWith } from '../session'
import type { SongSummary } from '../types'
import { type Part, readChoices, writeChoices } from './part'

const WORKS = 'songlist songs: [night-train] 3 finished, lantern 1 saved, harbour 4, paper-moon, tide !mp3, kite !check, moth !song'

/** A song as a line draws it: how many readings are off and whether it is finished or saved, nothing before there is a vocal, files that hide, or what is damaged. */
function drawnSong({ name, about }: { name: string; about: string }): SongSummary {
  const what = (['song', 'check'] as const).find((one) => about === `!${one}`)
  const [, off, how] = /^(\d+)(?: (finished|saved))?$/.exec(about) ?? []
  const fixes = off === undefined ? null : Number(off)
  const unheard = about === '!mp3' ? { short: "can't hear reverb or delay", full: '' } : null
  return { name, phrases: 0, checked: fixes === null ? null : 'today', level: null, fixes, damaged: what ? { what, why: '' } : null, unheard, source: 'vocal', finished: how === undefined ? null : { no: 2, saved: how === 'saved' }, saved: how === 'saved' ? 2 : null }
}

/** How far the last vocal has come. Neither an older meek nor the demo says whether it is finished, and a whole mix never is. */
function stateOf({ checked, source, finished }: SongSummary): string {
  if (checked === null) return 'no vocal yet'
  if (finished?.saved === true) return `saved, take ${finished.no}`
  if (finished) return 'finished, not saved yet'
  return finished === null && source === 'vocal' ? 'not finished yet' : ''
}

/** Where a person stands with a song. A take that was saved is still theirs when another one has come after it. */
function standsAt(song: SongSummary): string {
  if (song.damaged) return `! ${wrongWith(song.damaged)}`
  if (song.wrong) return `! ${song.wrong.why}`
  const { saved, finished } = song
  const older = typeof saved === 'number' && saved !== finished?.no ? `take ${saved} is saved` : ''
  return [stateOf(song), older].filter(Boolean).join(', ')
}

/** What only somebody who mixes asks for: how many readings are off, and what the files hide. */
function readingsOf({ checked, fixes, damaged, wrong, unheard }: SongSummary): string {
  if (damaged || wrong) return ''
  const off = fixes === 0 ? 'nothing off' : `${fixes} off`
  return [checked === null || fixes === null ? '' : off, unheard?.short].filter(Boolean).join(', ')
}

export const part: Part = {
  about: 'The songs there are. A damaged one says what to do about it.',
  start: WORKS,
  read(rest) {
    const read = readChoices(rest, true)
    if (!read) return WORKS
    return { label: read.label, items: read.items.map(drawnSong), modelValue: read.items.find(({ isOn }) => isOn)?.name }
  },
  write: (rest, picked) => writeChoices(rest, picked, true),
  isWide: true,
}
</script>

<script setup lang="ts">
import Button from './Button.vue'

defineProps<{ label?: string; items: readonly SongSummary[] }>()
/** `pick` is said for every press, also on the song that is open. */
const emit = defineEmits<{ add: []; pick: [name: string] }>()
/** The song that is open. */
const open = defineModel<string | undefined>()

function press(name: string) {
  open.value = name
  emit('pick', name)
}
</script>

<template>
  <div class="song-list">
    <ul :aria-label="label ?? 'songs'">
      <li v-for="song in items" :key="song.name">
        <button type="button" :aria-pressed="open === song.name" @click="press(song.name)">
          <span>{{ song.name }}</span><span class="says"><span :class="{ wrong: song.damaged || song.wrong }">{{ standsAt(song) }}</span><span class="about">{{ readingsOf(song) }}</span></span>
        </button>
      </li>
    </ul>
    <Button class="add" text="new song" @click="emit('add')" />
  </div>
</template>

<style scoped>
.song-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  min-width: 0;
}
ul {
  display: grid;
  grid-template-columns: fit-content(40%) minmax(0, 1fr);
  margin: 0;
  padding: 0;
  list-style: none;
}
li,
li button {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
}
li button {
  gap: 0 var(--space-16);
  align-items: center;
  min-height: var(--control);
  padding: var(--space-4) var(--space-8);
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
/* On a phone the readings go below. */
.says {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-16);
}
.about {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
[aria-pressed='true'] {
  background: var(--ink);
}
[aria-pressed='true'] span {
  color: var(--bg);
}
@media (hover: none), (max-width: 560px) {
  li button {
    min-height: 44px;
  }
  .add {
    height: 44px;
  }
}
</style>
