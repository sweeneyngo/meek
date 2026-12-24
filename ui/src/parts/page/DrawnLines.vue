<script setup lang="ts">
import type { Drawn } from '../drawing'
import { PARTS } from '../library'

defineProps<{ lines: readonly Drawn[] }>()
const emit = defineEmits<{ pick: [line: Drawn, picked: unknown] }>()
</script>

<template>
  <template v-for="line in lines" :key="line.at">
    <div v-if="line.word === 'row'" class="row"><DrawnLines :lines="line.inside" @pick="(inner, picked) => emit('pick', inner, picked)" /></div>
    <p v-else-if="line.word === 'note'" class="note">{{ line.rest }}</p>
    <component :is="PARTS.get(line.word)?.component" v-else v-bind="line.given" :class="{ wide: PARTS.get(line.word)?.holds || PARTS.get(line.word)?.isWide }" @update:model-value="(picked: unknown) => emit('pick', line, picked)">
      <div v-if="line.inside.length > 0" class="lines"><DrawnLines :lines="line.inside" @pick="(inner, picked) => emit('pick', inner, picked)" /></div>
    </component>
  </template>
</template>

<style scoped>
.lines {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-8) var(--space-12);
}
.wide,
.row,
.note {
  flex: 1 1 100%;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
}
.row > :deep(*) {
  flex: 1 1 220px;
}
.note {
  color: var(--dim);
}
</style>
