<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { type Care, partsText } from './care'
import type { Line } from './line'
import Button from './parts/Button.vue'

const props = defineProps<{ care: Care; line: Pick<Line, 'give'> }>()

const name = computed(() => props.care.openName.value)
const song = computed(() => props.care.song.value)
const bin = computed(() => props.care.bin.value)
const to = ref('')
const marks = ref('')
// Each field starts as the song is now, and keeps what you type until that changes.
watch(name, (now) => (to.value = now ?? ''), { immediate: true })
watch(
  () => (song.value ? partsText(song.value) : ''),
  (now) => (marks.value = now),
  { immediate: true },
)
const no = computed(() => (to.value.trim() === name.value || to.value.trim() === '' ? undefined : props.care.wrongName(to.value.trim())))
</script>

<template>
  <div class="song-care">
    <template v-if="name !== undefined">
      <form aria-label="rename the song" novalidate @submit.prevent="line.give('rename', to.trim())">
        <label>
          name of the open song
          <input v-model="to" type="text" aria-label="name of the open song" autocomplete="off" autocapitalize="none" spellcheck="false" />
        </label>
        <Button type="submit" text="rename" />
      </form>
      <p v-if="no" class="wrong" role="status">! {{ no }}</p>
      <form v-if="song" aria-label="the song’s parts" novalidate @submit.prevent="line.give('parts', marks.trim() || 'again')">
        <label>
          its parts. Leave it empty and meek finds them
          <input v-model="marks" type="text" aria-label="its parts" placeholder="0:00 intro, 0:14 verse" autocomplete="off" autocapitalize="none" spellcheck="false" />
        </label>
        <Button type="submit" text="save parts" />
      </form>
      <p class="files"><span>its original or its off-vocal</span> <Button text="other files" @click="line.give('new', `song ${name}`)" /></p>
      <p class="delete"><Button :text="`delete ${name}`" @click="line.give('delete', name)" /></p>
    </template>
    <ul v-if="bin.deleted.length > 0" aria-label="deleted songs">
      <li v-for="(one, at) in bin.deleted" :key="`${one.name} ${at}`">
        <span>{{ one.name }} <span class="about">deleted, {{ one.days }} days left</span></span>
        <Button text="bring back" @click="line.give('restore', one.name, () => care.restore(one.name, one.at))" />
      </li>
    </ul>
    <p v-if="bin.folder" class="about">A deleted song is kept for 30 days in {{ bin.folder }}</p>
  </div>
</template>

<style scoped>
.song-care {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  min-width: 0;
  padding-top: var(--space-8);
  border-top: var(--edge) solid var(--line);
}
form,
li {
  display: flex;
  align-items: flex-end;
  gap: var(--space-8);
}
li {
  align-items: center;
  justify-content: space-between;
}
label {
  flex: 1;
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
input::placeholder,
.about {
  color: var(--dim);
}
.wrong {
  color: var(--you);
}
.files {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-8);
}
ul {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}
p,
li span {
  overflow-wrap: anywhere;
}
/* A thumb needs more room than a mouse, and under 16px a phone zooms into what you type. */
@media (hover: none), (max-width: 560px) {
  input,
  .song-care :deep(button) {
    min-height: 44px;
  }
  input {
    font-size: max(16px, 1em);
  }
  /* Far enough from `save parts` that a thumb that slips doesn't land on it. */
  .delete {
    margin-top: var(--space-16);
  }
}
</style>
