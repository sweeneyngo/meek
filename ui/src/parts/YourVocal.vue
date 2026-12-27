<script lang="ts">
import type { CheckPhase } from '../session'
import type { Source } from '../types'
import { type Part, readChoices, writeChoices } from './part'

const LABELS: Record<Source, string> = { vocal: 'only my vocal', mix: 'my whole mix' }
const SOURCES: readonly Source[] = ['vocal', 'mix']
const WORKS = 'yourvocal night-train: [only my vocal], my whole mix'

export const part: Part = {
  about: 'Where your vocal goes in, on its own or as your whole mix.',
  start: `${WORKS}\nyourvocal night-train: only my vocal, [my whole mix] ! Your render has no voice where the original sings. Is it the right file?`,
  read(rest) {
    const [choices = '', ...wrong] = rest.split(' ! ')
    const read = readChoices(choices)
    const picked = SOURCES.find((source) => LABELS[source] === read?.items.find(({ isOn }) => isOn)?.name)
    if (!read || !picked) return WORKS
    const message = wrong.join(' ! ')
    return { song: read.label, items: SOURCES, modelValue: picked, phase: message === '' ? { kind: 'idle' } : { kind: 'failed', message } }
  },
  write(rest, picked) {
    const [choices = '', ...wrong] = rest.split(' ! ')
    const source = SOURCES.find((one) => one === picked)
    return source ? [writeChoices(choices, LABELS[source]), ...wrong].join(' ! ') : rest
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { LOST } from '../session'
import Button from './Button.vue'
import FileDrop from './FileDrop.vue'
import Words from './Words.vue'

/** `file` names one that was dropped beside the part, and `waits` says that it still has to be checked. With `isUnsaved`, it replaces a finished song that was never saved. */
const props = withDefaults(defineProps<{ song: string; items?: readonly Source[]; phase?: CheckPhase | undefined; file?: string | undefined; replaces?: boolean; isUnsaved?: boolean; waits?: boolean }>(), {
  items: () => SOURCES,
  phase: undefined,
  file: undefined,
})
const emit = defineEmits<{ pick: [file: File, source: Source]; listen: [] }>()
/** What you are dropping. */
const source = defineModel<Source>({ default: 'vocal' })

const held = ref(props.file)
// Another song has its own file, or none.
watch([() => props.song, () => props.file], () => (held.value = props.file))
const isBusy = computed(() => props.phase?.kind === 'uploading' || props.phase?.kind === 'measuring')
const DOING = { uploading: 'reading it', measuring: 'listening to it', idle: '', done: '', failed: '' }
const doing = computed(() => DOING[props.phase?.kind ?? 'idle'])

function pick(picked: File) {
  held.value = picked.name
  emit('pick', picked, source.value)
}
/** A drop anywhere on the part counts, also beside the button. */
function drop(e: DragEvent) {
  const picked = e.dataTransfer?.files[0]
  if (picked && !isBusy.value) pick(picked)
}
</script>

<template>
  <div class="your-vocal" @dragover.prevent @drop.prevent="drop">
    <p v-if="held">{{ held }} for {{ song }}<span v-if="source === 'mix'" class="about">, from the start of the song</span></p>
    <p v-else>{{ source === 'mix' ? `your whole mix of ${song}, from the start of the song` : `only your voice for ${song}. it can start anywhere` }}</p>
    <p v-if="isUnsaved">{{ LOST.song }}</p>
    <p v-if="replaces" class="about">{{ LOST.blocks }}</p>
    <Words label="it is" :items="items.map((one) => LABELS[one])" :model-value="LABELS[source]" @update:model-value="(label) => !isBusy && (source = items.find((one) => LABELS[one] === label) ?? source)" />
    <p class="about" role="status">{{ doing }}</p>
    <Button v-if="waits && !isBusy" class="listen" text="listen to it" @click="emit('listen')" />
    <!-- It takes its own drops, and they stop there. -->
    <FileDrop name="your vocal or your whole mix" :file="held" :wrong="phase?.kind === 'failed' ? phase.message : undefined" :is-busy="isBusy" is-main @pick="pick" @drop.stop />
  </div>
</template>

<style scoped>
.your-vocal {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  min-width: 0;
}
p {
  overflow-wrap: anywhere;
}
/* Out of the way, and still there for a screen reader to hear what comes. */
p:empty {
  position: absolute;
}
.about {
  color: var(--dim);
}
@media (hover: none), (max-width: 560px) {
  .your-vocal :deep(.words button) {
    min-height: 44px;
  }
  .listen {
    height: 44px;
  }
}
</style>
