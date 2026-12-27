<script setup lang="ts">
import { computed } from 'vue'
import { OFF } from './line'
import Rows from './parts/Rows.vue'
import { type Looked, type Takes, when } from './takes'

const props = defineProps<{ takes: Takes }>()
const emit = defineEmits<{ act: [verb: string, value: string] }>()

/** The one that is open. */
const shown = computed(() => props.takes.shown.value)

/** One without a number has its time for a name, and needs it no second time. */
const titleOf = ({ no, name }: Pick<Looked, 'no' | 'name'>) => (no === undefined ? name : `take ${name}`)
/** A row in `review` has little room, so its time stays in one piece. */
const about = ({ no, time, since }: Looked) => [since, no === undefined ? '' : when(time).replaceAll(' ', '\u00a0')].filter(Boolean).join(', ')
const rows = computed(() => props.takes.list.value.toReversed().map((one) => ({ name: titleOf(one), about: about(one), value: `${one.off} off` })))
/** What a column of the table is called. */
const column = (name: string) => {
  const one = props.takes.list.value.find((take) => take.name === name)
  return one ? titleOf(one) : name
}
/** A press on the open one closes it. */
const pick = (title: string) => emit('act', 'take', shown.value && title === titleOf(shown.value) ? OFF : title.replace('take ', ''))
</script>

<template>
  <div class="takes">
    <p v-if="rows.length === 0" class="said">no check yet</p>
    <template v-else>
      <!-- After a match the readings beside it count what your blocks make of it. -->
      <p class="said">as dropped, before your blocks</p>
      <Rows label="takes" :items="rows" :model-value="shown && titleOf(shown)" @pick="pick">
        <p v-if="shown?.rows.length === 0" class="said">nothing off in {{ shown.no === undefined ? 'this one' : titleOf(shown) }}</p>
        <table v-else-if="shown" :aria-label="`what is off in ${titleOf(shown)}`">
          <thead>
            <tr>
              <th scope="col">off</th>
              <th scope="col">{{ titleOf(shown) }}</th>
              <th v-if="shown.before !== null" scope="col">{{ column(shown.before) }}</th>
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
