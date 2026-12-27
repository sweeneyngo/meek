<script lang="ts">
import type { Role } from '../api'
import type { Doubt } from '../types'
import type { Part } from './part'

export type Slot = Extract<Role, 'full' | 'inst' | 'stem'>
/** Where meek is with a new song. `file` is the one that is being read, or the one that can't be used. `wrong` says that the song is there, and that its two files don't fit. */
export type NewSongPhase =
  | { kind: 'idle' }
  | { kind: 'uploading'; file: Slot }
  | { kind: 'measuring' }
  | { kind: 'failed'; message: string; file?: Slot | undefined }
  | { kind: 'wrong'; wrong: Doubt }

const SLOTS: { slot: Slot; name: string; hint: string }[] = [
  { slot: 'full', name: 'original song', hint: 'with the voice on it' },
  { slot: 'inst', name: 'off-vocal', hint: 'the music you mix on' },
  { slot: 'stem', name: 'original voice alone', hint: 'only if you have it' },
]

export const part: Part = {
  about: 'The files of a new song, its name, and its parts if you want to name them.',
  start: "newsong night-train\nnewsong night-train ! inst: The off-vocal can't be read. Is it a sound file?\nnewsong night-train ! swapped: the voice is in the off-vocal and not in the original",
  read(rest) {
    const said = /^(?<name>.*?)(?:(?:^|\s+)!\s+(?:(?<file>full|inst|stem|swapped|strangers|twins):\s*)?(?<message>.+))?$/.exec(rest)?.groups
    if (!said || rest === '') return 'newsong night-train'
    const { name, file, message } = said
    if (file === 'swapped' || file === 'strangers' || file === 'twins') return { name, phase: { kind: 'wrong', wrong: { kind: file, why: message } } }
    return { name, phase: message === undefined ? { kind: 'idle' } : { kind: 'failed', message, file } }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { SONG_NAME, songName, songThere } from '../format'
import Button from './Button.vue'
import FileDrop from './FileDrop.vue'

const props = defineProps<{
  /** What it is called to start with. */
  name?: string | undefined
  /** The songs there are, to say when one is replaced. */
  existing?: readonly string[] | undefined
  /** Those of them whose files are wrong: there, what you don't pick stays. */
  mends?: readonly string[] | undefined
  phase?: NewSongPhase | undefined
}>()
/** `update:name` is what stands in the name's field, for whoever wants to keep it. */
const emit = defineEmits<{ listen: [name: string, files: Record<Slot, File | null>, sections: string, keeps: boolean]; swap: []; anyway: []; 'update:name': [name: string] }>()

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
/** What is wrong with the two files together. It stands at the off-vocal, which is the one to change. */
const doubt = computed(() => (props.phase?.kind === 'wrong' && props.phase !== answered.value ? props.phase.wrong : undefined))
const isBusy = computed(() => props.phase?.kind === 'uploading' || props.phase?.kind === 'measuring')
const doing = computed(() => {
  const { phase } = props
  if (phase?.kind === 'measuring') return 'listening to it'
  return phase?.kind === 'uploading' ? `reading the ${SLOTS.find(({ slot }) => slot === phase.file)?.name}` : ''
})
const there = (name: string) => songThere(props.existing ?? [], name)
/** A song there is can be added again, whatever it is called: the command line allows more names than a new one gets here. */
const isName = (name: string) => SONG_NAME.test(name) || there(name) !== undefined
/** The name it is added under: that of the song there is, when it only differs in capitals. */
const sent = computed(() => there(typed.value.trim()) ?? typed.value.trim())
const isMended = computed(() => props.mends?.includes(sent.value) === true)
const longest = computed(() => Math.max(64, ...(props.existing ?? []).map((name) => name.length)))
const wrongName = computed(() => {
  const name = typed.value.trim()
  if (name === '') return missing.value.name
  return isName(name) ? undefined : "Use letters, digits, spaces and - _ . ( ) ' ! &"
})
const replaces = computed(() => {
  const old = there(typed.value.trim())
  if (old === undefined || doubt.value) return ''
  return isMended.value ? `Of ${old}, what you don’t pick stays.` : `You already have ${old}. This replaces it.`
})
function wrongAt(slot: Slot): string | undefined {
  if (failed.value?.file === slot) return failed.value.message
  return slot === 'inst' && doubt.value ? doubt.value.why : missing.value[slot]
}

/** Of a song whose files are wrong, what is there already and what to look for. */
const MENDS: Partial<Record<Slot, string>> = { full: 'the one there is', inst: 'from the same release' }
const hintAt = (slot: Slot) => (isMended.value ? MENDS[slot] : undefined)

/** What comes of going on with wrong files. */
const ANYWAY: Partial<Record<Doubt['kind'], string>> = {
  strangers: 'If you sang over this one, go on: meek then guesses how the singer was mixed.',
  swapped: 'Go on only if meek is wrong. If it isn’t, the other singer is in your song too.',
  twins: 'Go on only if meek is wrong. If it isn’t, it has no singer to set yours by.',
}

/** On a low screen, the row that something is wrong with may be away from the button that was pressed. */
const rows = useTemplateRef('rows')
watch([failed, doubt], async () => {
  await nextTick()
  const at = SLOTS.findIndex(({ slot }) => wrongAt(slot) !== undefined)
  rows.value?.[at]?.scrollIntoView({ block: 'nearest' })
})

function pick(slot: Slot, file: File) {
  files[slot] = file
  delete missing.value[slot]
  // An error that names no file may be about any of them.
  if (!failed.value?.file || failed.value.file === slot) answered.value = props.phase
  if (slot === 'full' && typed.value === '') typed.value = songName(file.name)
}


/** What has to be picked first. A song whose files are wrong keeps the one you don't pick. */
function notThere(): Partial<Record<Slot, string>> {
  const { full, inst } = files
  if (isMended.value && (full || inst)) return {}
  return {
    ...(!full && !isMended.value && { full: 'Pick the original song first.' }),
    ...(!inst && { inst: 'Pick the off-vocal first.' }),
  }
}

function listen() {
  if (isBusy.value) return
  const [name, first] = [sent.value, notThere()]
  missing.value = { ...(name === '' && { name: 'Give the song a name.' }), ...first }
  if (isName(name) && Object.keys(first).length === 0) emit('listen', name, { ...files }, sections.value, isMended.value)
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
    <div v-for="{ slot, name: what, hint } in SLOTS" :key="slot" ref="rows" class="slot">
      <FileDrop :name="what" :hint="hintAt(slot) ?? hint" :file="files[slot]?.name" :wrong="wrongAt(slot)" :is-busy="isBusy" @pick="(file) => pick(slot, file)" />
      <template v-if="slot === 'inst' && doubt">
        <p v-if="doubt.hint">{{ doubt.hint }}</p>
        <div class="ways">
          <Button v-if="doubt.kind === 'swapped'" text="swap" @click="emit('swap')" />
          <Button text="go on anyway" @click="emit('anyway')" />
        </div>
        <p class="about">{{ ANYWAY[doubt.kind] }}</p>
      </template>
    </div>
    <label>
      parts, if you want to name them
      <input v-model="sections" type="text" aria-label="parts, if you want to name them" placeholder="0:00 intro, 0:14 verse" autocomplete="off" autocapitalize="none" spellcheck="false" :readonly="isBusy" />
    </label>
    <p v-if="failed && !failed.file" class="wrong" role="alert">! {{ failed.message }}</p>
    <p class="about" role="status">{{ doing }}</p>
    <!-- The same two files once more would come out the same. -->
    <Button v-if="!doubt" class="listen" type="submit" text="listen to it" :aria-disabled="isBusy || undefined" />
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
.slot {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}
.ways {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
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
  .listen,
  .ways button {
    height: 44px;
  }
}
</style>
