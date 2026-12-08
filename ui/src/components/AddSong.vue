<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, type Role } from '../api'
import { SONG_NAME } from '../format'
import type { Song } from '../types'
import DropZone from './DropZone.vue'
import Icon from './Icon.vue'

const props = defineProps<{ existing: string[] }>()
const emit = defineEmits<{ close: []; created: [song: Song] }>()

type Phase = { kind: 'idle' } | { kind: 'uploading'; what: string } | { kind: 'measuring' } | { kind: 'failed'; message: string }

const dialog = ref<HTMLDialogElement | null>(null)
const name = ref('')
const files = ref<Record<'full' | 'inst' | 'stem', File | null>>({ full: null, inst: null, stem: null })
const sections = ref('')
const phase = ref<Phase>({ kind: 'idle' })
const busy = computed(() => phase.value.kind === 'uploading' || phase.value.kind === 'measuring')
const nameOk = computed(() => SONG_NAME.test(name.value.trim()))
const replacing = computed(() => props.existing.includes(name.value.trim()))
const ready = computed(() => nameOk.value && files.value.full !== null && files.value.inst !== null && !busy.value)

const SLOTS: { role: 'full' | 'inst' | 'stem'; label: string; hint: string }[] = [
  { role: 'full', label: 'Original release', hint: 'The full version with vocals, lossless if you have it' },
  { role: 'inst', label: 'Off-vocal', hint: 'The same instrumental you mix on' },
  { role: 'stem', label: 'Original vocal stem (optional)', hint: 'If you have it, meek skips separating the vocal' },
]

onMounted(() => dialog.value?.showModal())

function close() {
  if (!busy.value) emit('close')
}

async function run() {
  if (!ready.value) return
  const song = name.value.trim()
  try {
    for (const slot of SLOTS) {
      const f = files.value[slot.role]
      if (!f) continue
      phase.value = { kind: 'uploading', what: slot.label.replace(' (optional)', '').toLowerCase() }
      await api.upload(song, slot.role satisfies Role, f)
    }
    phase.value = { kind: 'measuring' }
    emit('created', await api.reference(song, sections.value))
  } catch (e) {
    phase.value = { kind: 'failed', message: e instanceof Error ? e.message : String(e) }
  }
}
</script>

<template>
  <dialog ref="dialog" class="card" aria-labelledby="add-title" @cancel.prevent="close">
    <header>
      <h2 id="add-title">Add a song</h2>
      <p>meek measures the original once, then checks every render you make against it.</p>
    </header>
    <div class="body">
      <label class="field">
        <span>Song name</span>
        <input v-model="name" type="text" placeholder="Snow halation" maxlength="64" :disabled="busy" autofocus />
        <small v-if="name && !nameOk" class="err">Use letters, digits, spaces and - _ . ( ) ' ! &amp;</small>
        <small v-else-if="replacing" class="warn">This replaces the stored original for {{ name.trim() }}, and its last check.</small>
      </label>
      <DropZone
        v-for="slot in SLOTS"
        :key="slot.role"
        :label="slot.label"
        :hint="slot.hint"
        :file="files[slot.role]"
        :disabled="busy"
        @pick="(f) => (files[slot.role] = f)"
      />
      <label class="field">
        <span>Sections (optional)</span>
        <input v-model="sections" type="text" placeholder="0:00 Intro, 0:14 Verse 1, 0:45 Chorus" :disabled="busy" />
        <small class="muted">Leave empty and meek finds them from the instrumental.</small>
      </label>
      <p v-if="phase.kind === 'failed'" class="banner bad"><Icon name="alert" /> <span>{{ phase.message }}</span></p>
    </div>
    <footer>
      <button class="btn primary" type="button" :disabled="!ready" @click="run">
        <Icon name="wave" />
        {{ phase.kind === 'uploading' ? `Sending the ${phase.what}…` : phase.kind === 'measuring' ? 'Measuring the original…' : 'Measure the original' }}
      </button>
      <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog {
  padding: 0;
  width: min(560px, calc(100vw - 24px));
  color: var(--ink);
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.45);
}
.body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-weight: 600;
}
.field input {
  font-weight: 400;
  border: 2px solid var(--line);
  border-radius: 12px;
  padding: 9px 12px;
  background: var(--card);
}
.field small {
  font-weight: 400;
  font-size: 13px;
}
.err {
  color: var(--bad);
}
.warn {
  color: var(--warn-ink);
}
</style>
