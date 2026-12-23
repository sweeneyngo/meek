<script setup lang="ts">
import { computed, ref } from 'vue'
import { DAWS, type Daw, PANELS, TRACKS } from '../daw'
import { FACES } from '../faces'
import { clock, signed } from '../format'
import { KNOBS, percent, place } from '../knobs'
import { arc, onDial } from '../pictures'
import type { Rack } from '../rack'
import type { Settings, Unit } from '../types'

const props = defineProps<{ rack: Rack; moves: Settings['moves'] }>()
const emit = defineEmits<{ listen: [time: number] }>()
const { units, desk, open, band, notes, highpass } = props.rack

const KEY = 'meek daw'
const known = (id: string | null): Daw => DAWS.find((d) => d.id === id)?.id ?? 'reaper'
const daw = ref<Daw>(known(localStorage.getItem(KEY)))
function choose(id: Daw) {
  daw.value = id
  localStorage.setItem(KEY, id)
}

const panel = computed(() => PANELS[daw.value][open.value](desk.value, band.value))
const pin = computed(() => FACES[open.value].pin)
const tracks = computed(() => TRACKS.map((t) => ({ ...t, units: t.units.filter((u) => units.includes(u)) })).filter((t) => t.units.length > 0))
const slot = (u: Unit) => (u === 'level' ? 'Volume' : PANELS[daw.value][u](desk.value, 0).plugin)
const spot = (at: number, radius: number) => onDial(at, radius, 22).map((v) => v.toFixed(1)).join(' ')
const extra = computed(() => {
  const low = highpass === null ? [] : [`Low cut: safe up to ${Math.round(highpass)} Hz for your lowest note.`]
  return { eq: low, comp: [], room: [], delay: [], level: notes }[open.value]
})
const faders = computed(() => [
  { name: 'Music', value: 0, you: false },
  { name: 'Vocal', value: desk.value.level, you: true },
])
const height = (v: number) => `${percent(0) * place(KNOBS.level.scale, v)}%`
</script>

<template>
  <section class="panel daw" aria-label="The same settings in your DAW">
    <div class="tabs" role="group" aria-label="Show settings for">
      <button v-for="d in DAWS" :key="d.id" type="button" :aria-pressed="daw === d.id" @click="choose(d.id)">{{ d.label }}</button>
    </div>
    <div class="desk">
      <div class="tracks" role="group" aria-label="Where each setting lives in your project">
        <div v-for="t in tracks" :key="t.name">
          <strong>{{ t.name }}</strong>
          <button v-for="u in t.units" :key="u" type="button" :aria-pressed="open === u" @click="rack.show(u)">
            <span aria-hidden="true" :style="{ background: FACES[u].pin }" />{{ slot(u) }}
          </button>
        </div>
      </div>
      <div class="plugin">
        <header>
          <h2>{{ panel.plugin }}</h2>
          <span>{{ panel.maker }}</span>
        </header>
        <div v-if="open === 'eq' && desk.eq.length > 1" class="bands" role="group" aria-label="Band">
          <button v-for="(_, i) in desk.eq" :key="i" type="button" :aria-pressed="band === i" @click="band = i">{{ i + 1 }}</button>
        </div>
        <template v-if="open === 'level'">
          <div class="mixer">
            <div v-for="f in faders" :key="f.name" class="strip" :class="{ you: f.you }">
              <div class="fader" aria-hidden="true"><span :style="{ bottom: height(f.value) }" /></div>
              <strong>{{ signed(f.value) }} dB</strong>
              <span>{{ f.name }}</span>
            </div>
          </div>
          <div v-if="moves.length > 0" class="moves">
            <strong>Volume automation</strong>
            <ol>
              <li v-for="[from, to, db] in moves" :key="from">
                <button type="button" @click="emit('listen', from)">
                  <span>{{ clock(from) }}–{{ clock(to) }}</span><b>{{ signed(db) }} dB</b>
                </button>
              </li>
            </ol>
          </div>
        </template>
        <dl v-else :class="{ dials: daw !== 'reaper' }">
          <div v-for="c in panel.controls" :key="c.name">
            <dt>{{ c.name }}</dt>
            <dd>{{ c.rough ? '≈ ' : '' }}{{ c.value }}</dd>
            <span v-if="c.at !== undefined && daw === 'reaper'" class="slider" aria-hidden="true"><i :style="{ left: `${100 * c.at}%`, background: pin }" /></span>
            <svg v-else-if="c.at !== undefined" aria-hidden="true" viewBox="0 0 44 41">
              <path :d="arc(0, 1, 18, 22)" fill="none" stroke="#AEBBB8" stroke-width="3.5" stroke-linecap="round" />
              <path :d="arc(0, c.at, 18, 22)" fill="none" :stroke="pin" stroke-width="3.5" stroke-linecap="round" />
              <circle cx="22" cy="22" r="12" fill="#2C3034" />
              <path :d="`M${spot(c.at, 5)}L${spot(c.at, 10)}`" stroke="#F2F0E8" stroke-width="2.5" stroke-linecap="round" />
            </svg>
          </div>
        </dl>
        <footer>
          <p v-for="n in extra" :key="n">{{ n }}</p>
          <p v-if="panel.controls.some((c) => c.rough)">≈ Finish these by ear.</p>
          <p>Put these after what you already use.</p>
        </footer>
      </div>
    </div>
  </section>
</template>

<style scoped src="./daw.css"></style>
