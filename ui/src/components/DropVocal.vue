<script setup lang="ts">
import { computed, ref } from 'vue'
import { type CheckPhase, busy as isBusy } from '../session'
import type { Song, Source } from '../types'
import DropZone from './DropZone.vue'

const props = defineProps<{ song: Song; phase: CheckPhase }>()
const emit = defineEmits<{ run: [song: string, file: File, source: Source] }>()

const CHOICES: { source: Source; label: string }[] = [
  { source: 'vocal', label: 'Only my vocal' },
  { source: 'mix', label: 'My whole mix' },
]
const source = ref<Source>(props.song.check?.source ?? 'vocal')
const file = ref<File | null>(null)
const busy = computed(() => isBusy(props.phase))
const label = computed(() => ({ uploading: 'Reading it…', measuring: 'Listening to it…' })[props.phase.kind === 'uploading' ? 'uploading' : 'measuring'])

function pick(f: File) {
  file.value = f
  emit('run', props.song.name, f, source.value)
}
</script>

<template>
  <div class="drop">
    <div class="choices" role="group" aria-label="What you're dropping">
      <button v-for="c in CHOICES" :key="c.source" type="button" class="plain" :aria-pressed="source === c.source" :disabled="busy" @click="source = c.source">{{ c.label }}</button>
    </div>
    <DropZone tall :label="busy ? label : 'Drop your vocal'" hint="Rendered from the start of the song" :file="file" :disabled="busy" @pick="pick" />
    <p v-if="phase.kind === 'failed'" class="oops" role="alert">{{ phase.message }}</p>
  </div>
</template>

<style scoped>
.drop {
  display: grid;
  gap: 12px;
}
.choices {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
