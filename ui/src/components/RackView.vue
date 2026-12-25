<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { readOnly } from '../api'
import type { Song, Unit } from '../types'
import { FACES } from '../faces'
import { KNOBS, clamp } from '../knobs'
import { loud } from '../pictures'
import type { Rack } from '../rack'
import type { Sound } from '../sound'
import CompScreen from './CompScreen.vue'
import DawPanel from './DawPanel.vue'
import DelayScreen from './DelayScreen.vue'
import EqScreen from './EqScreen.vue'
import PhraseBars from './PhraseBars.vue'
import RackUnit from './RackUnit.vue'
import RoomScreen from './RoomScreen.vue'
import UnitControls from './UnitControls.vue'
import VuMeter from './VuMeter.vue'

const props = defineProps<{ rack: Rack; sound: Sound; song: Song }>()
const emit = defineEmits<{ render: [] }>()
const { units, desk, marks, moves, out, words, played, open, band, action, original } = props.rack
const { time, playing, ear } = props.sound

const FPS = 100
/** The needles answer about as slowly as real ones. */
const SLOW = 25
const zero = loud(original)

function level(curve: Float32Array, at: number): number {
  const heard = curve.subarray(Math.max(0, at - SLOW), at + 1)
  const power = heard.reduce((sum, v) => sum + 10 ** (v / 10), 0) / Math.max(1, heard.length)
  return 10 * Math.log10(Math.max(power, 1e-9)) - zero
}

const frame = computed(() => Math.floor(time.value * FPS))
const levelRow = computed(() => played.value.report.dynamics.find((r) => r.key === 'level')?.diff ?? 0)
const theirs = computed(() => (playing.value ? level(original, frame.value) : 0))
const mine = computed(() => (playing.value ? level(played.value.loud, frame.value) : levelRow.value))
/** At rest, the needle shows how far it dips on loud words. */
const deepest = computed(() => {
  const dips = played.value.cut.toSorted()
  return dips[Math.floor(dips.length / 50)] ?? 0
})
const taken = computed(() => (playing.value ? (played.value.cut[frame.value] ?? 0) : deepest.value))
const good = (unit: Unit) => words.value[unit].status === 'ok'

const LABELS = {
  in: () => 'Switch in',
  fix: () => 'Set it for me',
  next: (u: Unit) => `Next: ${FACES[u].name}`,
  render: () => 'New render',
  done: () => (ear.value === 'you' ? 'Hear original' : 'Hear yours'),
}
const kind = computed(() => (readOnly && action.value.kind === 'render' ? 'done' : action.value.kind))
const label = computed(() => LABELS[kind.value](action.value.unit))

const shelf = ref<HTMLElement | null>(null)

/** The button that was pressed goes with its unit. Whoever pressed it by keyboard goes on from the next one. */
async function next(unit: Unit, byKey: boolean) {
  props.rack.show(unit)
  await nextTick()
  if (byKey) shelf.value?.querySelector<HTMLElement>('.big')?.focus()
}

function act(byKey: boolean) {
  const { unit } = action.value
  const does = {
    in: () => props.rack.flip(unit),
    fix: () => void props.rack.fix(unit),
    next: () => void next(unit, byKey),
    render: () => emit('render'),
    done: compare,
  }
  does[kind.value]()
}

function compare() {
  props.sound.hear(ear.value === 'you' ? 'original' : 'you')
  if (!playing.value) void props.sound.play()
}

function moveBand(i: number, freq: number, gain: number) {
  props.rack.turn(KNOBS.gain.set(KNOBS.freq.set(desk.value, freq, i), gain, i), 'eq')
}

function moveThreshold(threshold: number) {
  props.rack.turn(KNOBS.threshold.set(desk.value, clamp(threshold, KNOBS.threshold.scale.lo, 0), 0), 'comp')
}

function moveRoom(louder: number, longer: number) {
  const { decay, send } = KNOBS
  const longerRoom = decay.set(desk.value, clamp(desk.value.room.decay * 4 ** longer, decay.scale.lo, decay.scale.hi), 0)
  props.rack.turn(send.set(longerRoom, clamp(desk.value.room.send + louder, send.scale.lo, send.scale.hi), 0), 'room')
}

function moveDelay(louder: number, longer: number) {
  const { ms, echo } = KNOBS
  const later = ms.set(desk.value, clamp(desk.value.delay.ms * 4 ** longer, ms.scale.lo, ms.scale.hi), 0)
  props.rack.turn(echo.set(later, clamp(desk.value.delay.level + louder, echo.scale.lo, echo.scale.hi), 0), 'delay')
}
</script>

<template>
  <main class="pair" :style="{ '--units': units.length }">
    <div ref="shelf" class="rack">
      <RackUnit v-for="u in units" :key="u" :unit="u" :verdict="words[u]" :open="open === u" :out="out.has(u)" :class="{ noted: rack.stuck(u) }" @show="rack.show(u)" @flip="rack.flip(u)">
        <EqScreen
          v-if="u === 'eq'"
          :tone="played.tone"
          :floor="played.report.tone.floor_hz"
          :bands="desk.eq"
          :goals="marks.eq"
          :picked="band"
          :matched="good(u)"
          @pick="(i) => (band = i)"
          @move="moveBand"
        />
        <div v-else-if="u === 'comp'" class="two">
          <CompScreen :played="played" :time="time" :threshold="desk.comp.threshold" :goal="good(u) && !marks.comp.threshold ? null : marks.comp.threshold" :matched="good(u)" @move="moveThreshold" />
          <VuMeter name="dB turned down" label="How much the compressor turns your voice down" :value="taken" :lo="-12" :hi="0" :marks="[-12, -9, -6, -3, 0]" />
        </div>
        <RoomScreen v-else-if="u === 'room'" :report="played.report" :matched="good(u)" @move="moveRoom" />
        <DelayScreen v-else-if="u === 'delay'" :original="played.report.delay.status === 'unknown' ? null : played.report.delay.orig" :yours="desk.delay" :matched="good(u)" @move="moveDelay" />
        <div v-else class="three">
          <VuMeter name="Original" label="Loudness of the original voice" :value="theirs" :lo="-18" :hi="9" :hot="3" :marks="[-18, -12, -6, 0, 6]" />
          <VuMeter name="You" label="Loudness of your voice" :value="mine" :lo="-18" :hi="9" :hot="3" :marks="[-18, -12, -6, 0, 6]" />
          <PhraseBars :report="played.report" :duration="song.duration" :time="time" @seek="sound.seek" />
        </div>
        <UnitControls :unit="u" :rack="rack" :label="label" @act="act" />
      </RackUnit>
    </div>
    <DawPanel :rack="rack" :moves="moves" @listen="sound.seek" />
  </main>
</template>

<style scoped>
.pair {
  flex: 1 1 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: stretch;
}
/* The picture takes what is left of the window, so that every unit stays in view. */
.rack {
  --head: 44px;
  --knob: 110px;
  --left: clamp(104px, calc(100vh - 390px - var(--units) * 52px), 340px);
  --screen-height: var(--left);
  flex: 1.6 1 700px;
  min-width: 0;
  background: var(--ink);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
/* Makes room for the line that says what to do. */
.noted {
  --screen-height: max(104px, calc(var(--left) - 56px));
}
.two {
  display: grid;
  grid-template-columns: minmax(0, 1fr) calc(var(--screen-height) * 1.5);
  gap: 20px;
}
.three {
  display: grid;
  grid-template-columns: repeat(2, min(calc(var(--screen-height) * 1.3), 30%)) minmax(0, 1fr);
  gap: 20px;
}
.two > .vu,
.three > .vu {
  width: 100%;
  height: var(--screen-height);
}
@media (min-height: 940px) {
  .rack {
    --head: 58px;
    --knob: 132px;
    --left: clamp(104px, calc(100vh - 411px - var(--units) * 66px), 340px);
  }
}
@media (max-width: 1360px), (max-height: 760px) {
  .rack {
    --head: 40px;
    --knob: 100px;
  }
}
@media (max-width: 900px) {
  .rack {
    --head: 44px;
    --left: 210px;
    --knob: 116px;
    padding: 6px;
  }
  .three {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .three > .vu {
    height: auto;
  }
  .three > :last-child {
    grid-column: 1 / -1;
    height: 150px;
  }
}
@media (max-width: 620px) {
  .two {
    grid-template-columns: minmax(0, 1fr);
  }
  .two > .vu {
    height: auto;
  }
}
</style>
