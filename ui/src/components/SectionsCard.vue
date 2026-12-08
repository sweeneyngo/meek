<script setup lang="ts">
import { signed, stamp } from '../format'
import type { SectionRow } from '../types'
import StatusPill from './StatusPill.vue'

defineProps<{ sections: SectionRow[] }>()
const emit = defineEmits<{ listen: [t: number] }>()
</script>

<template>
  <section class="card">
    <header>
      <h2>Sections</h2>
      <p>Same letter means a similar instrumental. Click a row to listen.</p>
    </header>
    <div class="body scroll">
      <table>
        <thead>
          <tr>
            <th>Section</th>
            <th>Time</th>
            <th>Inst</th>
            <th>Original</th>
            <th>Yours</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in sections" :key="s.start" tabindex="0" @click="emit('listen', s.start)" @keydown.enter="emit('listen', s.start)">
            <td class="name">{{ s.name }}</td>
            <td data-label="Time">{{ stamp(s.start) }}–{{ stamp(s.end) }}</td>
            <td data-label="Inst">{{ signed(s.inst) }}</td>
            <td data-label="Original">{{ signed(s.orig) }}</td>
            <td data-label="Yours">{{ signed(s.yours) }}</td>
            <td class="verdict">
              <span v-if="s.orig === null" class="muted">No vocal</span>
              <template v-else>
                <StatusPill :status="s.status" />
                <span v-if="s.status === 'fix'" class="advice">{{ s.advice }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="muted foot">Inst is the section's loudness against the song average. Original and yours are vocal against inst in dB.</p>
    </div>
  </section>
</template>

<style scoped>
.scroll {
  overflow-x: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-size: 14px;
}
th {
  color: var(--ink-2);
  font-weight: 600;
  font-size: 13px;
}
td,
th {
  padding: 6px 12px 6px 0;
  text-align: right;
  border-bottom: 1px solid var(--line);
}
.name,
th:first-child,
.verdict,
th:last-child {
  text-align: left;
}
.name {
  font-weight: 650;
}
tbody tr {
  cursor: pointer;
}
tbody tr:hover {
  background: var(--sunken);
}
.advice {
  margin-left: 8px;
  color: var(--ink-2);
  font-size: 13px;
}
.foot {
  font-size: 13px;
  margin: 10px 0 0;
}

@media (max-width: 640px) {
  thead {
    display: none;
  }
  tbody tr {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }
  td {
    border: none;
    padding: 0;
    text-align: left;
  }
  td.name,
  td.verdict {
    flex-basis: 100%;
  }
  td[data-label]::before {
    content: attr(data-label) ' ';
    color: var(--ink-2);
    font-size: 12px;
  }
  .verdict {
    min-width: 0;
  }
}
</style>
