<script lang="ts">
import { type Daw, DAWS } from '../daw'
import { deskFor } from '../desk'
import type { Move } from '../types'
import { type Part, readChoices, writeChoices } from './part'

/** Settings only for a drawing: nobody's song. */
const DRAWN = deskFor({
  eq: [
    { kind: 'bell', freq: 320, gain: -2.5, bw: 1.4 },
    { kind: 'high shelf', freq: 5000, gain: 4.4, bw: 1 },
  ],
  comp: { threshold: -24, ratio: 3 },
  room: { decay: 1.4, send: -11, high_cut: 7500, low_cut: 220, width: 0.8 },
  delay: { ms: 469, level: -18, feedback: -9 },
  level: 7.7,
  moves: [],
})
const MOVES: Move[] = [
  [31.2, 38.5, -2],
  [62, 70.4, 1.5],
]

const idOf = (label: string) => DAWS.find((d) => d.label === label)?.id
const labelOf = (id: unknown) => DAWS.find((d) => d.id === id)?.label ?? ''
const LINE = `mixer you mix in: ${DAWS.map(({ label }, i) => (i === 0 ? `[${label}]` : label)).join(', ')}`

export const part: Part = {
  about: 'Your settings as a mixer: each plug-in on its track, and every number the way your DAW asks for it.',
  start: LINE,
  read(rest) {
    const read = readChoices(rest)
    const items = read?.items.flatMap(({ name }) => idOf(name) ?? []) ?? []
    if (!read || items.length < read.items.length) return LINE
    const on = read.items.find(({ isOn }) => isOn)?.name
    return { label: read.label, items, modelValue: on === undefined ? items[0] : idOf(on), desk: DRAWN, moves: MOVES }
  },
  write: (rest, picked) => writeChoices(rest, labelOf(picked)),
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BLOCKS } from '../blocks'
import { type Control, PANELS, TRACKS } from '../daw'
import { type Desk, UNITS } from '../desk'
import { FACES } from '../faces'
import { clock } from '../format'
import { KNOBS, place } from '../knobs'
import { useSize } from '../size'
import type { Unit } from '../types'
import Pane from './Pane.vue'
import Select from './Select.vue'
import Words from './Words.vue'

const props = withDefaults(
  defineProps<{
    /** Where every knob is. New settings show at once. */
    desk: Desk
    /** The units with a plug-in here: what meek has a use for, or less where some are off. */
    units?: readonly Unit[]
    /** The volume moves in use. */
    moves?: readonly Move[]
    /** What to know beside a unit's settings. */
    tips?: Partial<Record<Unit, readonly string[]>>
    label?: string
    /** The DAWs to pick from. */
    items?: readonly Daw[]
  }>(),
  { units: () => UNITS, moves: () => [], tips: () => ({}), label: 'you mix in', items: () => DAWS.map((d) => d.id) },
)
/** The DAW you mix in. */
const daw = defineModel<Daw>({ default: 'reaper' })
/** The unit whose plug-in stands beside the strips, or else the first one. A phone shows them all. */
const open = defineModel<Unit>('open')
const emit = defineEmits<{ listen: [time: number] }>()

/** Narrower than this, strips have no room for their names, and it is one list, track by track. */
const PHONE = 560
const el = ref<HTMLElement | null>(null)
const size = useSize(el)
// Measured at once too, so that a mixer that comes onto the page is never the phone's list for a frame.
onMounted(() => {
  if (el.value?.offsetWidth) size.value = { w: el.value.offsetWidth, h: el.value.offsetHeight }
})
const isPhone = computed(() => size.value.w < PHONE)

const labels = computed(() => props.items.map(labelOf))
function pick(label: string | undefined) {
  daw.value = idOf(label ?? '') ?? daw.value
}

const said = ({ value, rough }: Control) => `${rough ? '≈ ' : ''}${value}`
const kind = (unit: Unit) => FACES[unit].name.toLowerCase()

/** A unit's plug-in, with its controls once for each band of an EQ. */
function plugin(unit: Unit) {
  const panel = (band: number) => PANELS[daw.value][unit](props.desk, band)
  const { plugin: name, maker, controls } = panel(0)
  const bands = unit === 'eq' ? props.desk.eq.map((_, band) => panel(band).controls) : [controls]
  const rough = bands.flat().some((c) => c.rough)
  return { unit, name, maker, bands, notes: [...(props.tips[unit] ?? []), ...(rough ? ['≈ Finish these by ear.'] : [])] }
}
type Plugin = ReturnType<typeof plugin>

const tracks = computed(() =>
  TRACKS.map(({ name, units }) => ({
    name,
    /** The vocal's own track has the fader meek sets, and sends to the others. */
    isVocal: units.includes('level'),
    plugins: units.filter((u) => props.units.includes(u)).map(plugin),
  })).filter((t) => t.plugins.length > 0),
)
const plugins = computed(() => tracks.value.flatMap((t) => t.plugins))
/** Never another one in the place of one that is asked for: its numbers would be copied as that one's. */
const shown = computed(() => (open.value ? plugins.value.find((p) => p.unit === open.value) : plugins.value[0]))

/** Where a fader stands that nobody moves. */
const rest: Control = { name: 'Volume', value: KNOBS.level.show(0), at: place(KNOBS.level.scale, 0) }
const fader = (p: Plugin | undefined) => p?.bands[0]?.[0] ?? rest
/** The music stays where it is: your vocal's volume is set against it. */
const MUSIC = 'Music track'

const strips = computed(() => {
  const returns = tracks.value.filter((t) => !t.isVocal).flatMap((t) => t.plugins)
  return [
    ...tracks.value.map((t) => {
      const level = t.plugins.find((p) => p.unit === 'level')
      return {
        name: t.name,
        own: t.isVocal ? 'your plug-ins' : 'from the send',
        slots: t.plugins.filter((p) => p !== level),
        // The first control of a reverb or a delay is what you send to it.
        sends: (t.isVocal ? returns : []).map((p) => ({ unit: p.unit, amount: said(fader(p)) })),
        level,
      }
    }),
    { name: MUSIC, own: '', slots: [], sends: [], level: undefined },
  ]
})

/** A dot of a dial, as the guides draw it. `at` runs from 0 to 1 over 270 degrees. */
function dot(at: number, radius: number): string {
  const angle = ((270 * at - 225) * Math.PI) / 180
  const [x, y] = [Math.cos(angle), Math.sin(angle)].map((side) => Math.round(12 + radius * side))
  return `M${x} ${y}h2v2h-2z`
}
const RING = Array.from({ length: 19 }, (_, i) => i / 18)
/** The dots of a dial in each color: the ring that is left, the ring up to the knob, and the needle. */
function dial(at: number) {
  const ring = (isLit: boolean) => RING.filter((tick) => tick <= at + 0.004 === isLit).map((tick) => dot(tick, 9)).join('')
  return { line: ring(false), you: ring(true), ink: [1, 2, 3, 4, 5, 6].map((radius) => dot(at, radius)).join('') }
}
</script>

<template>
  <section ref="el" class="mixer" aria-label="The same settings in your DAW">
    <div>
      <Select v-if="isPhone" label="your DAW" :items="labels" :model-value="labelOf(daw)" @update:model-value="pick" />
      <Words v-else :label="label" :items="labels" :model-value="labelOf(daw)" @update:model-value="pick" />
    </div>

    <!-- On a phone: every plug-in, track by track. -->
    <div v-if="isPhone" class="tracks">
      <section v-for="t in tracks" :key="t.name" :aria-label="t.name">
        <h4>{{ t.name }}</h4>
        <div v-for="p in t.plugins" :key="p.unit" class="plugin">
          <!-- The fader is no plug-in: it is named after the desk it is on. -->
          <h5>{{ p.unit === 'level' ? p.maker : p.name }} <span>{{ kind(p.unit) }}</span></h5>
          <template v-for="(controls, band) in p.bands" :key="band">
            <p v-if="p.bands.length > 1" class="band">band {{ band + 1 }}</p>
            <dl class="pairs">
              <div v-for="c in controls" :key="c.name">
                <dt>{{ c.name }}</dt>
                <dd>{{ said(c) }}</dd>
              </div>
            </dl>
          </template>
          <p v-for="n in p.notes" :key="n" class="note">{{ n }}</p>
        </div>
      </section>
      <section :aria-label="MUSIC">
        <h4>{{ MUSIC }}</h4>
        <dl class="pairs">
          <div>
            <dt>{{ rest.name }}</dt>
            <dd>{{ rest.value }}</dd>
          </div>
        </dl>
      </section>
    </div>

    <!-- With more room: the strips of a mixer, and the plug-in that is open. -->
    <div v-else class="desk">
      <div class="strips">
        <Pane v-for="s in strips" :key="s.name" :title="s.name.replace(' track', '')" is-full>
          <div class="slots">
            <span v-if="s.own" class="own">{{ s.own }}</span>
            <button v-for="p in s.slots" :key="p.unit" type="button" :aria-current="p.unit === shown?.unit || undefined" @click="open = p.unit">{{ p.name }}</button>
          </div>
          <div class="sends">
            <button
              v-for="to in s.sends"
              :key="to.unit"
              type="button"
              :aria-current="to.unit === shown?.unit || undefined"
              :aria-label="`send to ${kind(to.unit)}, ${to.amount}`"
              @click="open = to.unit"
            >
              <span>&gt; {{ kind(to.unit) }}</span><span>{{ to.amount }}</span>
            </button>
          </div>
          <component
            :is="s.level ? 'button' : 'div'"
            class="fader"
            :class="{ you: s.level }"
            :type="s.level ? 'button' : undefined"
            :aria-current="(s.level && shown?.unit === 'level') || undefined"
            :aria-label="s.level ? `volume ${fader(s.level).value}` : undefined"
            @click="s.level && (open = 'level')"
          >
            <span class="rail" aria-hidden="true"><i :style="{ bottom: `${100 * (fader(s.level).at ?? 0)}%` }" /></span>
            <span>{{ fader(s.level).value }}</span>
          </component>
        </Pane>
      </div>
      <Pane v-if="shown" :title="shown.name">
        <p class="maker">{{ shown.maker }}</p>
        <template v-for="(controls, band) in shown.bands" :key="band">
          <p v-if="shown.bands.length > 1" class="band">band {{ band + 1 }}</p>
          <dl class="dials">
            <div v-for="c in controls" :key="c.name">
              <!-- A choice has no knob, and keeps the room of one. -->
              <svg viewBox="-1 -1 28 28" shape-rendering="crispEdges" aria-hidden="true">
                <path v-for="(d, color) in c.at === undefined ? {} : dial(c.at)" :key="color" :d="d" :fill="`var(--${color})`" />
              </svg>
              <dt>{{ c.name }}</dt>
              <dd>{{ said(c) }}</dd>
            </div>
          </dl>
        </template>
        <p v-for="n in shown.notes" :key="n" class="note">{{ n }}</p>
      </Pane>
      <p v-else-if="open" class="note">{{ BLOCKS[open].name }} is off</p>
    </div>

    <section v-if="moves.length > 0" class="moves" :class="{ phone: isPhone }" aria-label="Volume moves">
      <h4>Volume moves</h4>
      <ol>
        <li v-for="[from, to, db] in moves" :key="from">
          <button type="button" @click="emit('listen', from)">
            <span>{{ clock(from) }}–{{ clock(to) }}</span>
            <span>{{ KNOBS.level.show(db) }}</span>
          </button>
        </li>
      </ol>
    </section>
    <p class="note">Put these after what you already use.</p>
  </section>
</template>

<style scoped>
.mixer {
  container-type: inline-size;
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--space-10);
}
h4 {
  margin: 0;
  color: var(--you);
  font: var(--title-weight) var(--title-width) var(--title-size) / 20px var(--title-font);
  text-transform: uppercase;
  overflow-wrap: anywhere;
}
h5,
dt,
dd {
  margin: 0;
  font: inherit;
}
h5 span,
dt,
.band,
.note,
.maker,
.own {
  color: var(--dim);
}
dl,
ol {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* ---------- the list on a phone ---------- */
.tracks {
  display: grid;
  gap: var(--space-12);
}
/* Any further apart and a value loses its name. */
.tracks,
.moves.phone {
  max-width: 420px;
}
.plugin {
  margin-top: var(--space-10);
}
.band {
  margin-top: var(--space-4);
}
.pairs > div {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 var(--space-10);
  line-height: 21px;
}
.pairs dd {
  margin-left: auto;
}

/* ---------- the mixer ---------- */
.desk {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-10);
  align-items: start;
}
@container (min-width: 900px) {
  .desk {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  }
}
.strips {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--space-8);
}
.slots,
.sends {
  display: grid;
  align-content: start;
  gap: 2px;
  padding: var(--space-6) var(--space-6) 0;
}
.slots > *,
.sends > * {
  min-width: 0;
  min-height: var(--control);
  padding: 2px var(--space-4);
  border: var(--edge) solid var(--line);
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
.own {
  border-style: dotted;
}
.sends > * {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 var(--space-6);
}
.fader {
  margin-top: auto;
  display: grid;
  justify-items: center;
  gap: var(--space-6);
  padding: var(--space-12) 0 var(--space-6);
  white-space: normal;
}
.rail {
  position: relative;
  width: 40px;
  height: 104px;
}
/* The slot the cap runs in, and a mark where a fader that nobody moved stands. */
.rail::before,
.rail::after {
  content: '';
  position: absolute;
  background: var(--line);
}
.rail::before {
  top: 0;
  bottom: 0;
  left: calc(50% - 1px);
  width: var(--edge);
}
.rail::after {
  right: 4px;
  left: 4px;
  top: calc(50% - 1px);
  height: var(--edge);
}
.rail i {
  position: absolute;
  z-index: 1;
  left: 8px;
  right: 8px;
  height: 10px;
  margin-bottom: -5px;
  background: var(--dim);
}
.you .rail i {
  background: var(--you);
}
.desk button[aria-current] {
  background: var(--ink);
  color: var(--bg);
}
/* On the white ground the cap and the slot still have to show. */
.fader[aria-current] .rail {
  background: var(--bg);
}
.maker {
  margin-bottom: var(--space-8);
  text-align: right;
}
.dials {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 148px), 1fr));
  gap: var(--space-10) var(--space-8);
}
.band + .dials {
  margin: var(--space-4) 0 var(--space-10);
}
.dials > div {
  display: grid;
  grid-template: auto auto / 28px minmax(0, 1fr);
  column-gap: var(--space-8);
  overflow-wrap: anywhere;
}
.dials svg {
  grid-row: 1 / 3;
  width: 28px;
  height: 28px;
  margin-top: 4px;
}
.note {
  margin-top: var(--space-8);
}

/* ---------- the volume moves ---------- */
.moves ol {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4) var(--space-12);
  margin-top: var(--space-4);
}
.moves button {
  min-height: var(--control);
  display: flex;
  align-items: center;
  gap: var(--space-10);
  padding: 0 var(--space-6);
  border: var(--edge) solid var(--line);
}
.moves button span:first-child {
  color: var(--dim);
}
/* A thumb gets all of the row. */
.moves.phone li,
.moves.phone button {
  width: 100%;
}
.moves.phone button {
  min-height: 44px;
  justify-content: space-between;
  padding: 0;
  border: 0;
}
</style>
