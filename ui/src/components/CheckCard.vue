<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { when } from '../format'
import { busy as isBusy, type CheckPhase } from '../session'
import type { Song, Source } from '../types'
import DropZone from './DropZone.vue'
import Icon from './Icon.vue'

const props = defineProps<{ song: Song; phase: CheckPhase }>()
const emit = defineEmits<{ run: [song: string, file: File, source: Source] }>()

const CHOICES: { source: Source; title: string; example: string }[] = [
  { source: 'vocal', title: 'Vocal bus', example: 'Your processed vocal with its reverb and delay returns, rendered from the start of the off-vocal.' },
  { source: 'mix', title: 'Full mix', example: 'Your whole song before mastering. meek subtracts the off-vocal to find the vocal.' },
]

const source = ref<Source>(props.song.check?.source ?? 'vocal')
const file = ref<File | null>(null)
const picked = ref(false)
const busy = computed(() => isBusy(props.phase))
const phase = computed<CheckPhase>(() => (picked.value && !busy.value ? { kind: 'idle' } : props.phase))

watch(
  () => props.phase.kind,
  (kind) => {
    if (kind === 'done') file.value = null
  },
)

function pick(f: File) {
  file.value = f
  picked.value = true
}

function run() {
  const f = file.value
  if (!f || busy.value) return
  picked.value = false
  emit('run', props.song.name, f, source.value)
}
</script>

<template>
  <section class="card">
    <header>
      <h2>Check your mix</h2>
      <p>Render from REAPER on the off-vocal's timeline and drop it here.</p>
    </header>
    <div class="body">
      <div class="choices" role="radiogroup" aria-label="What you're dropping">
        <button
          v-for="c in CHOICES"
          :key="c.source"
          type="button"
          role="radio"
          class="choice"
          :class="{ on: source === c.source }"
          :aria-checked="source === c.source"
          :disabled="busy"
          @click="source = c.source"
        >
          <strong>{{ c.title }}</strong>
          <span class="muted">{{ c.example }}</span>
        </button>
      </div>
      <DropZone label="Drop your render here" hint="or click to choose a WAV, FLAC or MP3" :file="file" :disabled="busy" @pick="pick" />
      <p v-if="phase.kind === 'failed'" class="banner bad msg"><Icon name="alert" /> <span>{{ phase.message }}</span></p>
      <p v-else-if="phase.kind === 'done'" class="banner good msg"><Icon name="check" /> <span>Measured. The recipe and chart now show this render.</span></p>
    </div>
    <footer>
      <button class="btn primary" type="button" :disabled="!file || busy" @click="run">
        <Icon name="sliders" /> {{ phase.kind === 'uploading' ? 'Sending…' : phase.kind === 'measuring' ? 'Measuring…' : 'Measure it' }}
      </button>
      <span v-if="song.check" class="muted last">
        Last check {{ when(song.check.time) }}, {{ song.check.source === 'mix' ? 'full mix' : 'vocal bus' }}:
        {{ song.check.input.split('/').at(-1) }}
      </span>
      <span v-else class="muted last">No check yet.</span>
    </footer>
  </section>
</template>

<style scoped>
.body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.choice {
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  border-radius: 14px;
  background: var(--card);
  padding: 12px 14px;
  cursor: pointer;
  font-size: 13px;
}
.choice strong {
  font-size: 15px;
}
.choice.on {
  border-color: var(--primary);
  background: var(--sunken);
}
.msg {
  font-size: 14px;
}
.last {
  font-size: 13px;
  overflow-wrap: anywhere;
}
@media (max-width: 520px) {
  .choices {
    grid-template-columns: 1fr;
  }
}
</style>
