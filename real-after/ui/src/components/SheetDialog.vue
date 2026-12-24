<script setup lang="ts">
import { onMounted, ref } from 'vue'

const props = defineProps<{ title: string; busy: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)

onMounted(() => dialog.value?.showModal())

function close() {
  if (!props.busy) emit('close')
}
</script>

<template>
  <dialog ref="dialog" class="panel" :aria-label="title" @cancel.prevent="close">
    <header>
      <h2>{{ title }}</h2>
      <button type="button" class="plain" :disabled="busy" @click="close">Close</button>
    </header>
    <slot />
  </dialog>
</template>

<style scoped>
dialog {
  width: min(600px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  border: 0;
  padding: 22px;
  color: var(--ink);
}
dialog::backdrop {
  background: rgb(21 23 26 / 0.6);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 16px;
}
</style>
