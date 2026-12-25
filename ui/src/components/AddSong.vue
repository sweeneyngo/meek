<script setup lang="ts">
import { computed, ref } from 'vue'
import { api, type Role } from '../api'
import { SONG_NAME, songName, songThere } from '../format'
import type { Song } from '../types'
import DropZone from './DropZone.vue'
import SheetDialog from './SheetDialog.vue'

const props = defineProps<{ existing: string[] }>()
const emit = defineEmits<{ close: []; created: [song: Song] }>()

type Phase = { kind: 'idle' } | { kind: 'busy'; what: string } | { kind: 'failed'; message: string }
type Slot = Extract<Role, 'full' | 'inst' | 'stem'>

const name = ref('')
const files = ref<Record<Slot, File | null>>({ full: null, inst: null, stem: null })
const sections = ref('')
const phase = ref<Phase>({ kind: 'idle' })
const busy = computed(() => phase.value.kind === 'busy')
const replacing = computed(() => songThere(props.existing, name.value.trim()))
/** A song there is can be added again, whatever it is called: the command line allows more names than a new one gets here. */
const nameOk = computed(() => SONG_NAME.test(name.value.trim()) || replacing.value !== undefined)
const longest = computed(() => Math.max(64, ...props.existing.map((one) => one.length)))
const ready = computed(() => nameOk.value && files.value.full !== null && files.value.inst !== null && !busy.value)
const label = computed(() => (phase.value.kind === 'busy' ? phase.value.what : 'Listen to it'))

const SLOTS: { role: Slot; label: string; hint: string }[] = [
  { role: 'full', label: 'Original song', hint: 'With the voice on it' },
  { role: 'inst', label: 'Off-vocal', hint: 'The music you mix on' },
  { role: 'stem', label: 'Original voice alone', hint: 'Only if you have it' },
]

function pick(role: Slot, file: File) {
  files.value[role] = file
  if (role === 'full' && name.value === '') name.value = songName(file.name)
}

async function run() {
  if (!ready.value) return
  const song = replacing.value ?? name.value.trim()
  try {
    for (const { role, label: what } of SLOTS) {
      const f = files.value[role]
      if (!f) continue
      phase.value = { kind: 'busy', what: `Reading: ${what}` }
      await api.upload(song, role, f)
    }
    phase.value = { kind: 'busy', what: 'Listening…' }
    emit('created', await api.reference(song, sections.value))
  } catch (e) {
    phase.value = { kind: 'failed', message: e instanceof Error ? e.message : String(e) }
  }
}
</script>

<template>
  <SheetDialog title="Add a song" :busy="busy" @close="emit('close')">
    <form @submit.prevent="run" @dragover.prevent @drop.prevent>
      <label>
        <strong>Name</strong>
        <input v-model="name" type="text" :maxlength="longest" :disabled="busy" autofocus />
        <span v-if="name && !nameOk">Use letters, digits, spaces and - _ . ( ) ' ! &amp;</span>
        <span v-else-if="replacing">You already have {{ replacing }}. This replaces it.</span>
      </label>
      <DropZone v-for="s in SLOTS" :key="s.role" :label="s.label" :hint="s.hint" :file="files[s.role]" :disabled="busy" @pick="(f) => pick(s.role, f)" />
      <details>
        <summary>Name the parts yourself</summary>
        <label>
          <input v-model="sections" type="text" placeholder="0:00 Intro, 0:14 Verse, 0:45 Chorus" aria-label="Parts" :disabled="busy" />
        </label>
      </details>
      <p v-if="phase.kind === 'failed'" class="oops" role="alert">{{ phase.message }}</p>
      <button class="big" type="submit" :disabled="!ready">{{ label }}</button>
    </form>
  </SheetDialog>
</template>

<style scoped>
form {
  display: grid;
  gap: 12px;
}
label {
  display: grid;
  gap: 4px;
}
input {
  width: 100%;
  min-height: 46px;
  padding: 0 12px;
  border: 2px solid var(--ink);
  border-radius: 6px;
  background: #fff;
}
summary {
  min-height: 32px;
  cursor: pointer;
  font-weight: 600;
}
</style>
