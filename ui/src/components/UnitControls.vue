<script setup lang="ts">
import { computed } from 'vue'
import { readOnly } from '../api'
import { KNOBS, KNOBS_OF, type KnobId, scaleOf } from '../knobs'
import type { Rack } from '../rack'
import type { Unit } from '../types'
import { redo } from '../verdict'
import KnobDial from './KnobDial.vue'

const props = defineProps<{ unit: Unit; rack: Rack; label: string }>()
const emit = defineEmits<{ act: [byKey: boolean] }>()
const { desk, marks, words, band, action, open } = props.rack

const matched = computed(() => words.value[props.unit].status === 'ok')
const knobs = computed(() =>
  KNOBS_OF[props.unit].map((id) => {
    const knob = KNOBS[id]
    const goal = knob.get(marks.value, band.value)
    const value = knob.get(desk.value, band.value)
    return { id, name: knob.name, small: knob.small ?? false, value, text: knob.show(value), goal: words.value[props.unit].status === 'unknown' ? null : goal, scale: scaleOf(id, goal) }
  }),
)
const stuck = computed(() => props.rack.stuck(props.unit))
const riding = computed(() => props.unit === 'level' && (marks.value.riding || desk.value.riding))

const turn = (id: KnobId, value: number) => props.rack.turn(KNOBS[id].set(desk.value, value, band.value), props.unit)
const ride = () => props.rack.turn({ ...desk.value, riding: !desk.value.riding }, 'level')
</script>

<template>
  <p v-if="stuck" class="redo">{{ redo(unit, words[unit], !readOnly) }}</p>
  <div class="row">
    <div class="knobs">
      <div v-if="unit === 'eq' && desk.eq.length > 1" class="bands" role="group" aria-label="EQ band">
        <button v-for="(_, i) in desk.eq" :key="i" type="button" :aria-pressed="band === i" :aria-label="`Band ${i + 1}`" @click="band = i">{{ i + 1 }}</button>
      </div>
      <KnobDial
        v-for="k in knobs"
        :key="k.id"
        :name="k.name"
        :text="k.text"
        :value="k.value"
        :scale="k.scale"
        :goal="k.goal"
        :matched="matched"
        :small="k.small"
        @turn="(v) => turn(k.id, v)"
        @snap="turn(k.id, k.goal ?? k.value)"
      />
      <button v-if="riding" type="button" class="ride" :aria-pressed="desk.riding" @click="ride">Volume moves<br />{{ desk.riding ? 'On' : 'Off' }}</button>
    </div>
    <button v-if="open === unit" type="button" class="big" :class="{ green: action.kind === 'next' || action.kind === 'done' }" @click="(e) => emit('act', e.detail === 0)">{{ label }}</button>
  </div>
</template>

<style scoped>
.redo {
  padding: 10px 14px;
  border-radius: 6px;
  background: var(--ink);
  color: var(--bone);
  font-weight: 600;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.knobs {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px clamp(10px, 1.2vw, 18px);
}
.bands {
  align-self: center;
  display: grid;
  gap: 6px;
}
.bands button {
  width: 44px;
  height: 34px;
  border: 0;
  border-radius: 5px;
  background: var(--ink);
  color: var(--bone);
  font-weight: 700;
}
.bands button[aria-pressed='true'] {
  background: var(--bone);
  color: var(--ink);
}
.ride {
  align-self: center;
  min-height: 60px;
  padding: 0 14px;
  border: 0;
  border-radius: 6px;
  background: var(--ink);
  color: var(--bone);
  font-weight: 700;
}
.ride[aria-pressed='true'] {
  background: var(--bone);
  color: var(--ink);
}
.green {
  background: var(--match);
}
@media (max-width: 520px) {
  .big {
    flex: 1 1 100%;
  }
}
</style>
