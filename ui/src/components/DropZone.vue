<script setup lang="ts">
import { ref } from 'vue'
import Icon from './Icon.vue'

const props = defineProps<{ label: string; hint: string; file: File | null; disabled?: boolean }>()
const emit = defineEmits<{ pick: [file: File] }>()
const over = ref(false)
const input = ref<HTMLInputElement | null>(null)

function take(files: FileList | null | undefined) {
  const f = files?.[0]
  if (f && !props.disabled) emit('pick', f)
}

function drop(e: DragEvent) {
  over.value = false
  take(e.dataTransfer?.files)
}

const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} kB`)
</script>

<template>
  <label
    class="zone"
    :class="{ over, chosen: file, disabled }"
    @dragover.prevent="over = !disabled"
    @dragleave="over = false"
    @drop.prevent="drop"
  >
    <input ref="input" type="file" accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg" class="sr-only" :disabled="disabled" @change="take(input?.files)" />
    <Icon :name="file ? 'music' : 'upload'" :size="22" />
    <span class="text">
      <strong>{{ file ? file.name : label }}</strong>
      <span class="muted">{{ file ? `${size(file.size)} · click or drop to replace` : hint }}</span>
    </span>
  </label>
</template>

<style scoped>
.zone {
  display: flex;
  align-items: center;
  gap: 12px;
  border: 2px dashed var(--axis);
  border-radius: 14px;
  padding: 14px 16px;
  cursor: pointer;
  background: var(--card);
}
.zone:focus-within {
  outline: 3px solid var(--ink);
  outline-offset: 2px;
}
.zone.over {
  border-color: var(--primary);
  background: var(--sunken);
}
.zone.chosen {
  border-style: solid;
  border-color: var(--line);
}
.zone.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.text strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.text span {
  font-size: 13px;
}
</style>
