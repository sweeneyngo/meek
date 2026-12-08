<script setup lang="ts">
import { computed } from 'vue'
import { hz, num, signed, stamp } from '../format'
import { recipe } from '../recipe'
import type { Report } from '../types'
import Icon from './Icon.vue'

const props = defineProps<{ report: Report }>()
const emit = defineEmits<{ listen: [t: number] }>()
const plan = computed(() => recipe(props.report))
</script>

<template>
  <section class="card">
    <header>
      <h2>What to change</h2>
      <p>In mixing order. Each step assumes the ones above it are done.</p>
    </header>
    <div class="body">
      <p v-if="plan.steps.length === 0" class="banner good">
        <Icon name="check" />
        <span>Your vocal sits like the original's. Nothing to change.</span>
      </p>
      <ol v-else class="steps">
        <li v-for="(step, i) in plan.steps" :key="i" class="step">
          <span class="n">{{ i + 1 }}</span>
          <div class="what">
            <h3>{{ step.title }}</h3>
            <p class="muted">{{ step.detail }}</p>
            <div v-if="step.kind === 'eq'" class="bands">
              <span v-for="(b, j) in step.bands" :key="j" class="band">
                <strong>{{ signed(b.gain) }} dB</strong>
                {{ b.kind }} at {{ hz(b.freq) }}<template v-if="b.kind === 'bell'">, {{ num(b.bw) }} oct</template>
              </span>
            </div>
            <div v-if="step.kind === 'section'" class="chips">
              <button class="chip" type="button" @click="emit('listen', step.start)">
                <Icon name="play" :size="12" /> Listen from {{ stamp(step.start) }}
              </button>
            </div>
            <div v-if="step.kind === 'rides'" class="chips">
              <button v-for="r in step.rides" :key="r.start" class="chip" type="button" @click="emit('listen', r.start)">
                <Icon name="play" :size="12" /> {{ stamp(r.start) }}–{{ stamp(r.end) }} <strong>{{ signed(r.db) }} dB</strong>
              </button>
            </div>
          </div>
        </li>
      </ol>
      <ul v-if="plan.tips.length" class="tips">
        <li v-for="t in plan.tips" :key="t">{{ t }}</li>
      </ul>
      <details v-if="plan.unknown.length" class="unknown">
        <summary>{{ plan.unknown.length }} {{ plan.unknown.length === 1 ? 'reading' : 'readings' }} meek couldn't judge</summary>
        <ul>
          <li v-for="u in plan.unknown" :key="u">{{ u }}</li>
        </ul>
      </details>
    </div>
  </section>
</template>

<style scoped>
.steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.step {
  display: flex;
  gap: 12px;
}
.n {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--warn-soft);
  color: var(--warn-ink);
  font-weight: 750;
  display: grid;
  place-items: center;
}
.what h3 {
  font-size: 16px;
}
.what p {
  margin: 2px 0 0;
  font-size: 14px;
}
.bands,
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.band {
  background: var(--sunken);
  border-radius: 10px;
  padding: 4px 10px;
  font-size: 14px;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 2px solid var(--line);
  border-bottom-width: 3px;
  background: var(--card);
  border-radius: 999px;
  padding: 3px 12px;
  font-size: 13px;
  cursor: pointer;
}
.tips {
  margin: 16px 0 0;
  padding-left: 18px;
  color: var(--ink-2);
  font-size: 14px;
}
.unknown {
  margin-top: 12px;
  font-size: 14px;
  color: var(--ink-2);
}
.unknown summary {
  cursor: pointer;
  font-weight: 600;
}
</style>
