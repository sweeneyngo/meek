<script lang="ts">
import type { Part } from './part'

const WORKS = 'filedrop off-vocal: the music you mix on'

export const part: Part = {
  about: 'A place to drop or pick one file, which says right there what is wrong with it.',
  start: `${WORKS}\nfiledrop original song: with the voice on it ! The original song can't be read. Is it a sound file?`,
  read(rest) {
    const said = /^(?<name>[^:!]+?)\s*(?::\s*(?<hint>.*?))?(?:\s+!\s+(?<wrong>.+))?$/.exec(rest)?.groups
    if (!said?.['name']) return WORKS
    return { name: said['name'], hint: said['hint'] ?? '', wrong: said['wrong'] }
  },
  isWide: true,
}
</script>

<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from 'vue'

const props = defineProps<{
  /** What the file is: `off-vocal`. */
  name: string
  hint?: string | undefined
  /** The name of the file that is there. */
  file?: string | undefined
  /** What is wrong with it. */
  wrong?: string | undefined
  /** meek is at work on it: nothing else can be picked for now. */
  isBusy?: boolean
  /** The one thing to do here: the whole width, in your color. */
  isMain?: boolean
}>()
const emit = defineEmits<{ pick: [file: File] }>()

const id = useId()
const input = useTemplateRef('input')
const over = ref(false)
const press = computed(() => {
  if (props.isMain) return props.file !== undefined || props.wrong !== undefined ? 'pick another file' : 'pick a file'
  if (props.file === undefined) return 'pick'
  return props.wrong === undefined ? 'change' : 'pick another'
})

function take(files: FileList | null | undefined) {
  const file = files?.[0]
  if (file && !props.isBusy) emit('pick', file)
}

function open() {
  if (!props.isBusy) input.value?.click()
}

/** Forgets the choice at once, so that picking a file with the same name again counts. */
function chosen() {
  take(input.value?.files)
  if (input.value) input.value.value = ''
}

/** Going from one thing inside to the next is not leaving. */
function leave({ currentTarget: place, relatedTarget: to }: DragEvent) {
  if (!(place instanceof Node && to instanceof Node && place.contains(to))) over.value = false
}

/** Also when nothing can be taken: the browser would open the file instead of the page. */
function drop(e: DragEvent) {
  over.value = false
  take(e.dataTransfer?.files)
}
</script>

<template>
  <div class="file-drop" :class="{ over, main: isMain }" role="group" :aria-label="name" @dragover.prevent="over = !isBusy" @dragleave="leave" @drop.prevent="drop">
    <div class="row">
      <span v-if="!isMain" class="what">
        <span>{{ name }}</span>
        <span class="about" :title="file">{{ file ?? hint }}</span>
      </span>
      <p v-if="wrong" :id="id" class="wrong" role="alert">! {{ wrong }}</p>
      <button type="button" :aria-label="isMain ? undefined : `${press} the ${name}`" :aria-disabled="isBusy || undefined" :aria-describedby="wrong ? id : undefined" @click="open">{{ press }}</button>
    </div>
    <input ref="input" type="file" accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg" hidden @change="chosen" />
  </div>
</template>

<style scoped>
.file-drop {
  min-width: 0;
  outline: var(--edge) dashed transparent;
  outline-offset: 2px;
}
.over {
  outline-color: var(--ink);
}
/* What is wrong goes under the name and the button, or over the button that is all there is. */
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-4) var(--space-8);
}
.what {
  display: grid;
  min-width: 0;
}
.about {
  overflow: hidden;
  color: var(--dim);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wrong {
  grid-row: 2;
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
  color: var(--you);
}
button {
  grid-row: 1;
  grid-column: 2;
  min-height: var(--control);
  padding: 0 var(--space-8);
  border: var(--edge) solid var(--line);
}
[aria-disabled='true'] {
  color: var(--dim);
  cursor: default;
}
.main .row {
  grid-template-columns: minmax(0, 1fr);
}
.main .wrong {
  grid-row: 1;
}
.main button {
  grid-row: auto;
  grid-column: 1;
  border-color: transparent;
  background: var(--you);
  color: var(--bg);
}
.main [aria-disabled='true'] {
  border-color: var(--line);
  background: none;
  color: var(--dim);
}
/* A thumb needs more room than a mouse. */
@media (hover: none), (max-width: 560px) {
  button {
    min-width: 44px;
    min-height: 44px;
  }
}
</style>
