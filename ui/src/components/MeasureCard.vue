<script setup lang="ts">
import { num, signed } from '../format'
import type { Report } from '../types'
import StatusPill from './StatusPill.vue'

defineProps<{ report: Report }>()
</script>

<template>
  <section class="card">
    <header>
      <h2>Measurements</h2>
      <p>
        Original against yours<template v-if="report.house_n">, and the median of your {{ report.house_n }} references (house)</template>.
      </p>
    </header>
    <div class="body scroll">
      <table v-for="group in [{ title: 'Level and dynamics', rows: report.dynamics }, { title: 'Space', rows: report.space }]" :key="group.title">
        <caption>{{ group.title }}</caption>
        <thead>
          <tr>
            <th>Measure</th>
            <th>Original</th>
            <th>Yours</th>
            <th v-if="report.house_n">House</th>
            <th>Difference</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in group.rows" :key="row.key">
            <td class="name">{{ row.label }}</td>
            <td data-label="Original">{{ num(row.orig) }}</td>
            <td data-label="Yours">{{ num(row.yours) }}</td>
            <td v-if="report.house_n" data-label="House">{{ num(row.house) }}</td>
            <td data-label="Difference">{{ signed(row.diff) }}</td>
            <td class="verdict">
              <StatusPill :status="row.status" />
              <span v-if="row.status !== 'ok'" class="advice">{{ row.advice }}</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="muted delay"><strong>Delay:</strong> {{ report.delay.advice }}</p>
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
  margin-bottom: 14px;
}
caption {
  text-align: left;
  font-weight: 700;
  padding: 4px 0;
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
  vertical-align: top;
}
td:first-child,
th:first-child,
.verdict,
th:last-child {
  text-align: left;
}
.verdict {
  min-width: 260px;
}
.advice {
  display: block;
  color: var(--ink-2);
  font-size: 13px;
  margin-top: 2px;
}
.delay {
  margin: 0;
  font-size: 14px;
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
