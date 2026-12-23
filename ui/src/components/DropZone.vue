<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{ label: string; hint: string; file: File | null; disabled?: boolean; tall?: boolean }>()
const emit = defineEmits<{ pick: [file: File] }>()
const over = ref(false)
const input = ref<HTMLInputElement | null>(null)

function take(files: FileList | null | undefined) {
  const f = files?.[0]
  if (f && !props.disabled) emit('pick', f)
}

/** Forgets the choice at once, so that picking a file with the same name again counts. */
function chosen() {
  take(input.value?.files)
  if (input.value) input.value.value = ''
}

function drop(e: DragEvent) {
  over.value = false
  take(e.dataTransfer?.files)
}
</script>

<template>
  <label class="zone" :class="{ over, chosen: file, disabled, tall }" @dragover.prevent="over = !disabled" @dragleave="over = false" @drop.prevent="drop">
    <input ref="input" type="file" accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg" class="sr-only" :disabled="disabled" @change="chosen" />
    <span class="jack" aria-hidden="true" />
    <span class="text">
      <strong>{{ label }}</strong>
      <span>{{ file ? file.name : hint }}</span>
    </span>
  </label>
</template>

<style scoped>
.zone {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 18px;
  border-radius: 8px;
  background: var(--ink);
  color: var(--bone);
  cursor: pointer;
}
.tall {
  flex-direction: column;
  justify-content: center;
  min-height: 210px;
  text-align: center;
}
.jack {
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: #000;
  box-shadow:
    inset 0 0 0 9px #8a9290,
    inset 0 0 0 13px #3a4044;
}
.tall .jack {
  width: 76px;
  height: 76px;
  box-shadow:
    inset 0 0 0 14px #8a9290,
    inset 0 0 0 20px #3a4044;
}
.over,
.zone:hover:not(.disabled) {
  background: #2c3034;
}
.over .jack,
.chosen .jack {
  background: var(--match);
}
.disabled {
  cursor: default;
}
.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
strong {
  font: 700 24px/1.1 var(--title);
}
.tall strong {
  font-size: 34px;
}
.text span {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
