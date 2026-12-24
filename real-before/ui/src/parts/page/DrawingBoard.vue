<script setup lang="ts">
import { computed, ref } from 'vue'
import { type Drawn, afterPick, readDrawing } from '../drawing'
import Look from '../Look.vue'
import Button from '../Button.vue'
import DrawnLines from './DrawnLines.vue'

/** Lines on one side and what they draw on the other. Either can be changed. */
defineProps<{ name: string }>()
const text = defineModel<string>({ required: true })
const drawing = computed(() => readDrawing(text.value))
const said = ref('')

const pick = (line: Drawn, picked: unknown) => (text.value = afterPick(text.value, line, picked))

async function copy() {
  try {
    await navigator.clipboard.writeText(text.value)
    said.value = 'copied'
  } catch {
    said.value = '! copy them by hand, this browser won’t'
  }
}
</script>

<template>
  <div class="board">
    <div class="side">
      <div class="lines" :data-text="`${text}\n`">
        <textarea v-model="text" :aria-label="`${name}, as lines`" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" @input="said = ''" />
      </div>
      <!-- Always there, so that it is read out after the typing and not at every key. -->
      <div class="wrong" role="status">
        <p v-for="(wrong, i) in drawing.wrong" :key="i">! {{ wrong }}</p>
      </div>
      <p class="copy"><Button text="copy lines" :aria-label="`copy lines of ${name}`" @click="copy" /><span role="status">{{ said }}</span></p>
    </div>
    <Look class="drawn" :theme="drawing.theme" :faces="drawing.faces" :aria-label="`${name}, drawn`" role="group">
      <DrawnLines :lines="drawing.drawn" @pick="pick" />
    </Look>
  </div>
</template>

<style scoped>
.board {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  gap: var(--space-16);
  align-items: start;
}
.side {
  display: grid;
  gap: var(--space-6);
}
/* The same text behind it makes the field as high as its lines need, however they wrap. */
.lines {
  display: grid;
}
.lines::after {
  content: attr(data-text);
  visibility: hidden;
}
.lines::after,
textarea {
  grid-area: 1 / 1;
  min-width: 0;
  padding: var(--space-8) var(--space-10);
  border: var(--edge) solid var(--line);
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  resize: none;
}
textarea:focus-visible {
  border-color: var(--ink);
  outline: none;
}
.wrong {
  color: var(--you);
  overflow-wrap: anywhere;
}
.copy {
  display: flex;
  align-items: center;
  gap: var(--space-10);
  color: var(--dim);
}
.drawn {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: start;
  gap: var(--space-8) var(--space-12);
  min-height: 80px;
  padding: var(--space-12);
  overflow-x: auto;
  border: var(--edge) solid var(--line);
}
@media (max-width: 820px) {
  .board {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-8);
  }
}
</style>
