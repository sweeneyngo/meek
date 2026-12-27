<script lang="ts">
import { clamp } from '../knobs'
import type { Reading, Unit } from '../readings'
import type { Part } from './part'

/** How far apart fills a bar in a drawn line, which has no limits to go by. */
const FULL: Record<Unit, number> = { dB: 12, s: 1.8, ms: 400 }
/** `decay 1.62 1.90 s`, `tone 4.2 dB` for how far apart, `decay by ear`, `[level]` for one that is close enough, `(esses)` for one that meek leaves, and `a line sticks out` after its numbers. */
const ITEM = /^(?<name>\[[^[\]]+\]|\([^()]+\)|[^\d[\]()]+?) (?:by ear|(?<yours>none|[-−+]?\d+(?:\.\d+)?)(?: (?<theirs>none|[-−+]?\d+(?:\.\d+)?))? (?<unit>dB|ms|s)(?: (?<sticks>a line|a part) sticks out)?)$/

const minus = (s: string) => s.replace('-', '−')
const number = (s: string) => Number(s.replace('−', '-'))

function lean(yours: string, theirs: string, unit: Unit): number {
  if (yours === 'none') return theirs === 'none' ? 0 : -1
  if (theirs === 'none') return 1
  return clamp((number(yours) - (theirs === '' ? 0 : number(theirs))) / FULL[unit], -1, 1)
}

const isUnit = (word: string): word is Unit => word in FULL

/** One drawn row, or nothing if it can't be read. */
function rowOf(text: string): Reading | null {
  const found = ITEM.exec(text.trim().replace(/\s+/g, ' '))?.groups
  if (!found) return null
  const word = (name: string) => found[name] ?? ''
  const [label, unit] = [word('name').replace(/^[[(]|[\])]$/g, ''), word('unit')]
  if (!isUnit(unit)) return { label, yours: '', theirs: '', unit: 'dB', lean: null, status: 'unknown' }
  const [yours, theirs] = [minus(word('yours')), minus(word('theirs'))]
  const read: Reading = { label, yours, theirs, unit, lean: lean(yours, theirs, unit), status: label === word('name') ? 'fix' : 'ok', ...(word('name').startsWith('(') ? { isLeft: true } : {}) }
  return word('sticks') === '' ? read : { ...read, sticks: word('sticks') }
}

/** The demo song, as meek hears the demo vocal. */
const DEMO =
  'tone 2.1 dB, (presence) 7.3 4.4 dB, (esses) 36.2 39.7 dB, evenness 6.8 9.2 dB, reverb none -17.9 dB, decay by ear, reverb tone by ear, reverb width by ear, delay none 370 ms, width none -15.6 dB, level 2.4 4.2 dB, swing 3.9 2.7 dB a line sticks out'

export const part: Part = {
  about: 'Everything meek hears in a vocal, yours beside the original’s, and how far apart they are.',
  start: 'readings demo',
  read(rest) {
    const rows = (rest === 'demo' ? DEMO : rest).split(',').map(rowOf)
    return rows.every((row) => row !== null) ? { rows } : 'readings tone 4.2 dB, [evenness] 4.1 3.9 dB, decay by ear'
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { said } from '../readings'

const props = defineProps<{ rows: readonly Reading[] }>()
const off = computed(() => props.rows.filter(({ status }) => status === 'fix').length)

/** From the middle, where the original is, to the side you are off to. */
const bar = (at: number) => ({ left: `${50 + 50 * Math.min(at, 0)}%`, width: `${Math.max(2, 50 * Math.abs(at))}%` })
</script>

<template>
  <div class="readings">
    <div class="heads" aria-hidden="true">
      <div v-for="at in 2" :key="at" class="head">
        <span class="label">{{ at === 1 ? `${off} off` : '' }}</span>
        <span class="yours">you</span>
        <span class="between" />
        <span class="theirs">original</span>
      </div>
    </div>
    <ul class="rows" :aria-label="`you against the original, ${off} off`">
      <li v-for="(row, at) in rows" :key="at" class="row" :class="[row.status, { left: row.isLeft }]">
        <span class="aloud">{{ said(row) }}</span>
        <span class="label" aria-hidden="true">{{ row.label }}</span>
        <span class="yours" aria-hidden="true">{{ row.yours }}</span>
        <span v-if="row.status === 'unknown'" class="between ear" aria-hidden="true">by ear</span>
        <span v-else-if="row.sticks" class="between sticks" aria-hidden="true"><span>{{ row.sticks }}</span><span>sticks out</span></span>
        <span v-else class="between lean" aria-hidden="true"><span v-if="row.lean !== null" :style="bar(row.lean)" /></span>
        <span class="theirs" aria-hidden="true">{{ row.theirs }}</span>
        <span class="unit" aria-hidden="true">{{ row.status === 'unknown' ? '' : row.unit }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* It lays out its rows by its own size, so it says itself how high one column of them is. */
.readings {
  flex: 1 1 auto;
  height: calc(13 * var(--text-line) + var(--space-8));
  min-width: 0;
  min-height: 0;
  container: readings / size;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: var(--space-4) 0;
  white-space: nowrap;
}
.heads {
  flex: 1 0 var(--text-line);
  max-height: 24px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  color: var(--dim);
}
.head,
.row {
  display: flex;
  align-items: center;
  padding: 0 var(--space-8);
}
.head + .head {
  display: none;
}
.head .yours {
  color: var(--you);
}
/* Over the original's numbers and their unit. */
.head .theirs {
  flex-basis: 8ch;
}
.rows {
  flex: 12 0 calc(12 * var(--text-line));
  max-height: 408px;
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  position: relative;
  flex: 1 0 var(--text-line);
}
.label {
  flex: 0 0 12ch;
}
.yours,
.theirs {
  flex: 0 0 6ch;
}
.yours {
  text-align: right;
}
.theirs {
  color: var(--original);
}
.unit {
  flex: 0 0 2ch;
  color: var(--dim);
}
.row .yours {
  color: var(--you);
}
.row.ok .yours {
  color: var(--ink);
}
.between {
  flex: 1;
  min-width: 20px;
  margin: 0 var(--space-8);
}
.ear {
  color: var(--dim);
  text-align: center;
}
/* Where there is no room for all of it, `sticks out` wraps below and is not seen. */
.sticks {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  column-gap: 1ch;
  height: var(--text-line);
  margin: 0;
  overflow-y: clip;
  color: var(--you);
}
.lean {
  position: relative;
  height: 11px;
  background: repeating-linear-gradient(90deg, var(--line) 0 2px, transparent 2px 10%);
}
.lean::before {
  content: '';
  position: absolute;
  left: 50%;
  top: -2px;
  bottom: -2px;
  width: 2px;
  margin-left: -1px;
  background: var(--original);
}
.lean span {
  position: absolute;
  top: 1px;
  bottom: 1px;
  background: var(--you);
}
.ok .lean span {
  background: var(--ink);
}
/* What meek leaves on purpose steps back. */
.row.left .yours {
  color: var(--dim);
}
.left .lean span {
  background: var(--dim);
}
/* Its words wrap inside, or the sentence would stick out of the page unseen. */
.aloud {
  white-space: normal;
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
/* Narrower than its numbers and a bar of some length, the room around the bar goes first. */
@container readings (max-width: 36ch) {
  .head,
  .row {
    padding: 0;
  }
  .between {
    min-width: 0;
    margin: 0 2px;
  }
}
/* Not even `a line` fits between the numbers. It is still read aloud. */
@container readings (max-width: 32ch) {
  .sticks span {
    display: none;
  }
}
/* Wide, and too low for one column: two of them, each under its own heading. */
@container readings (min-width: 660px) and (max-height: 240px) {
  .heads {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--space-16);
  }
  .head + .head {
    display: flex;
  }
  .rows {
    flex: 6 0 calc(6 * var(--text-line));
    max-height: 204px;
    display: grid;
    grid-template: repeat(6, minmax(var(--text-line), 1fr)) / repeat(2, minmax(0, 1fr));
    grid-auto-flow: column;
    column-gap: var(--space-16);
  }
}
</style>
