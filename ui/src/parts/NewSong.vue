<script lang="ts">
import type { Role } from '../api'
import type { Part } from './part'

export type Slot = Extract<Role, 'full' | 'inst' | 'stem'>
/** Where meek is with a new song. `file` is the one that is being read, or the one that is wrong. */
export type NewSongPhase =
  | { kind: 'idle' }
  | { kind: 'uploading'; file: Slot }
  | { kind: 'measuring' }
  | { kind: 'failed'; message: string; file?: Slot | undefined }

const SLOTS: { slot: Slot; name: string; hint: string }[] = [
  { slot: 'full', name: 'original song', hint: 'with the voice on it' },
  { slot: 'inst', name: 'off-vocal', hint: 'the music you mix on' },
  { slot: 'stem', name: 'original voice alone', hint: 'only if you have it' },
]

export const part: Part = {
  about: 'The files of a new song, its name, and its parts if you want to name them.',
  start: "newsong night-train\nnewsong night-train ! inst: The off-vocal can't be read. Is it a sound file?",
  read(rest) {
    const said = /^(?<name>.*?)(?:(?:^|\s+)!\s+(?:(?<file>full|inst|stem):\s*)?(?<message>.+))?$/.exec(rest)?.groups
    if (!said || rest === '') return 'newsong night-train'
    const { name, file, message } = said
    return { name, phase: message === undefined ? { kind: 'idle' } : { kind: 'failed', message, file } }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useId, watch } from 'vue'
import { SONG_NAME, songName, songThere } from '../format'
import Button from './Button.vue'
import FileDrop from './FileDrop.vue'

const props = defineProps<{
  /** What it is called to start with. */
  name?: string | undefined
  /** The songs there are, to say when one is replaced. */
  existing?: readonly string[] | undefined
  phase?: NewSongPhase | undefined
}>()
/** `update:name` is what stands in the name's field, for whoever wants to keep it. */
const emit = defineEmits<{ listen: [name: string, files: { full: File; inst: File; stem: File | null }, sections: string]; 'update:name': [name: string] }>()

const id = useId()
const typed = ref(props.name ?? '')
const sections = ref('')
const files = reactive<Record<Slot, File | null>>({ full: null, inst: null, stem: null })
/** What this part itself has to say, beside where it is missing. */
const missing = ref<Partial<Record<Slot | 'name', string>>>({})
/** Once another file is picked where something was wrong, that is answered. */
const answered = shallowRef<NewSongPhase>()
// Another song starts with nothing of the one before. What was typed here comes back the same, and clears nothing.
watch(
  () => props.name,
  (name = '') => {
    if (name === typed.value) return
    typed.value = name
    sections.value = ''
    Object.assign(files, { full: null, inst: null, stem: null })
    missing.value = {}
    answered.value = props.phase
  },
)
watch(typed, (name) => emit('update:name', name))

const failed = computed(() => (props.phase?.kind === 'failed' && props.phase !== answered.value ? props.phase : undefined))
const isBusy = computed(() => props.phase?.kind === 'uploading' || props.phase?.kind === 'measuring')
const doing = computed(() => {
  const { phase } = props
  if (phase?.kind === 'measuring') return 'listening to it'
  return phase?.kind === 'uploading' ? `reading the ${SLOTS.find(({ slot }) => slot === phase.file)?.name}` : ''
})
const there = (name: string) => songThere(props.existing ?? [], name)
/** A song there is can be added again, whatever it is called: the command line allows more names than a new one gets here. */
const isName = (name: string) => SONG_NAME.test(name) || there(name) !== undefined
const longest = computed(() => Math.max(64, ...(props.existing ?? []).map((name) => name.length)))
const wrongName = computed(() => {
  const name = typed.value.trim()
  if (name === '') return missing.value.name
  return isName(name) ? undefined : "Use letters, digits, spaces and - _ . ( ) ' ! &"
})
const replaces = computed(() => {
  const old = there(typed.value.trim())
  return old === undefined ? '' : `You already have ${old}. This replaces it.`
})
const wrongAt = (slot: Slot) => (failed.value?.file === slot ? failed.value.message : missing.value[slot])

function pick(slot: Slot, file: File) {
  files[slot] = file
  delete missing.value[slot]
  // An error that names no file may be about any of them.
  if (!failed.value?.file || failed.value.file === slot) answered.value = props.phase
  if (slot === 'full' && typed.value === '') typed.value = songName(file.name)
}

/** The name it is added under: that of the song there is, when it only differs in capitals. */
const sent = computed(() => there(typed.value.trim()) ?? typed.value.trim())

function listen() {
  if (isBusy.value) return
  const name = sent.value
  const { full, inst, stem } = files
  missing.value = {
    ...(name === '' && { name: 'Give the song a name.' }),
    ...(!full && { full: 'Pick the original song first.' }),
    ...(!inst && { inst: 'Pick the off-vocal first.' }),
  }
  if (isName(name) && full && inst) emit('listen', name, { full, inst, stem }, sections.value)
}
</script>

<template>
  <!-- A drop that misses a row would open the file in the browser, and lose what was typed. -->
  <form class="new-song" aria-label="new song" novalidate @submit.prevent="listen" @dragover.prevent @drop.prevent>
    <label>
      name
      <input v-model="typed" type="text" aria-label="name" :maxlength="longest" autocomplete="off" autocapitalize="none" spellcheck="false" :readonly="isBusy" :aria-describedby="`${id}name`" />
    </label>
    <p :id="`${id}name`" :class="wrongName ? 'wrong' : 'about'" role="status">{{ wrongName ? `! ${wrongName}` : replaces }}</p>
    <FileDrop v-for="{ slot, name: what, hint } in SLOTS" :key="slot" :name="what" :hint="hint" :file="files[slot]?.name" :wrong="wrongAt(slot)" :is-busy="isBusy" @pick="(file) => pick(slot, file)" />
    <label>
      parts, if you want to name them
      <input v-model="sections" type="text" aria-label="parts, if you want to name them" placeholder="0:00 intro, 0:14 verse" autocomplete="off" autocapitalize="none" spellcheck="false" :readonly="isBusy" />
    </label>
    <p v-if="failed && !failed.file" class="wrong" role="alert">! {{ failed.message }}</p>
    <p class="about" role="status">{{ doing }}</p>
    <Button class="listen" type="submit" text="listen to it" :aria-disabled="isBusy || undefined" />
  </form>
</template>

<style scoped>
.new-song {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  min-width: 0;
}
input {
  display: block;
  width: 100%;
  min-height: var(--control);
  border: 0;
  border-bottom: var(--edge) solid var(--line);
  border-radius: 0;
  background: none;
  color: var(--ink);
  font: inherit;
}
input::placeholder {
  color: var(--dim);
}
.about {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
p {
  overflow-wrap: anywhere;
}
/* Out of the way, and still there for a screen reader to hear what comes. */
p:empty {
  position: absolute;
}
.listen[aria-disabled='true'] {
  color: var(--dim);
  cursor: default;
}
/* A thumb needs more room than a mouse, and under 16px a phone zooms into what you type. */
@media (hover: none), (max-width: 560px) {
  input {
    min-height: 44px;
    font-size: max(16px, 1em);
  }
  .listen {
    height: 44px;
  }
}
</style>
