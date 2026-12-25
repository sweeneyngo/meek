<script setup lang="ts">
import { computed } from 'vue'
import { OFF } from './line'
import Rows from './parts/Rows.vue'
import type { Takes } from './takes'

const props = defineProps<{ takes: Takes }>()
const emit = defineEmits<{ act: [verb: string, value: string] }>()

/** The one that is open. */
const shown = computed(() => props.takes.shown.value)

/** `14:02` for one from today and `25 dec` for an older one, by your own clock: a row in `review` has little room. */
const when = (time: string) => {
  const at = new Date(time)
  const isToday = at.toDateString() === new Date().toDateString()
  return at.toLocaleString('en-GB', isToday ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }).toLowerCase().replaceAll(' ', '\u00a0')
}
const rows = computed(() => props.takes.list.value.toReversed().map(({ n, time, off, since }) => ({ name: `take ${n}`, about: [since, when(time)].filter(Boolean).join(', '), value: `${off} off` })))
/** A press on the open one closes it. */
const pick = (name: string) => emit('act', 'take', name === `take ${shown.value?.n}` ? OFF : name.replace('take ', ''))
</script>

<template>
  <div class="takes">
    <p v-if="rows.length === 0" class="said">no check yet</p>
    <template v-else>
      <!-- After a match the readings beside it count what your blocks make of it. -->
      <p class="said">as dropped, before your blocks</p>
      <Rows label="takes" :items="rows" :model-value="shown && `take ${shown.n}`" @pick="pick">
        <p v-if="shown?.rows.length === 0" class="said">nothing off in take {{ shown.n }}</p>
        <table v-else-if="shown" :aria-label="`what is off in take ${shown.n}`">
          <thead>
            <tr>
              <th scope="col">off</th>
              <th scope="col">take {{ shown.n }}</th>
              <th v-if="shown.before !== null" scope="col">take {{ shown.before }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shown.rows" :key="row.label">
              <th scope="row">{{ row.label }}</th>
              <td>{{ row.now }}</td>
              <td v-if="shown.before !== null" class="was">{{ row.was }}</td>
            </tr>
          </tbody>
        </table>
      </Rows>
    </template>
  </div>
</template>

<style scoped>
.takes {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-4) 0;
}
.said,
table {
  padding: 0 var(--space-8);
}
.said,
.was,
thead th {
  color: var(--dim);
}
table {
  width: 100%;
  /* Collapsed, it would have no room at its sides, and its words would not line up with the rows. */
  border-collapse: separate;
  border-spacing: 0;
}
th,
td {
  padding: 0 var(--space-8) 0 0;
  font-weight: normal;
  text-align: left;
  vertical-align: top;
}
</style>
