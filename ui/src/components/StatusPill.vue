<script setup lang="ts">
import type { Status } from '../types'
import Icon from './Icon.vue'

defineProps<{ status: Status }>()
const LABEL: Record<Status, string> = { ok: 'Matches', fix: 'Change', unknown: "Can't tell" }
const ICON = { ok: 'check', fix: 'alert', unknown: 'help' } as const
</script>

<template>
  <span class="pill" :class="status">
    <Icon :name="ICON[status]" :size="14" />
    {{ LABEL[status] }}
  </span>
</template>

<style scoped>
.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px 1px 6px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
}
.ok {
  color: var(--ink-2);
  font-weight: 500;
  padding-left: 0;
}
.fix {
  background: var(--warn-soft);
  color: var(--warn-ink);
}
.unknown {
  background: var(--sunken);
  color: var(--ink-2);
}
</style>
