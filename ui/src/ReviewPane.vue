<script setup lang="ts">
/** What meek would change, one block at a time. Taking it is the same as `match` and that block. */
import { computed, nextTick, ref, watch } from 'vue'
import Suggestion from './parts/Suggestion.vue'
import type { Advice, Review } from './review'

const props = defineProps<{
  review: Review
  /** The open block. */
  open?: string | undefined
}>()
const emit = defineEmits<{ act: [verb: string, value?: string] }>()

function gainOf({ fewer }: Advice): string {
  if (fewer === 0) return 'fine-tuning'
  return fewer > 0 ? `${fewer} fewer off` : `${-fewer} more off for now`
}
const advice = computed(() => props.review.advice.value)
const yours = computed(() => props.review.yours.value)
const kept = computed(() => props.review.kept.value)
const left = computed(() => props.review.left.value)
const says = computed(() => {
  if (advice.value === null) return 'working out what would help'
  if (advice.value.length > 0) return 'best first, one block at a time'
  return yours.value.length > 0 ? 'the rest is for you to change' : 'nothing left to suggest'
})

/** Once is enough: the second press on a card would stop what the first began. */
const take = ({ unit, name }: Advice) => props.review.taking.value !== unit && emit('act', 'match', name)

/** The button that was pressed goes away with its card, so the keyboard goes on with the same one of the next card. */
const box = ref<HTMLElement | null>(null)
const feet = () => [...(box.value?.querySelectorAll<HTMLElement>('.foot') ?? [])]
watch(advice, async () => {
  const active = document.activeElement
  if (!box.value?.contains(active)) return
  const card = feet().findIndex((foot) => foot.contains(active))
  const isKeep = active?.matches('.foot button:last-child') === true
  await nextTick()
  if (document.activeElement !== document.body) return
  const next = feet().at(Math.min(Math.max(card, 0), feet().length - 1))
  ;(next?.querySelector<HTMLElement>(isKeep ? 'button:last-child' : 'button') ?? box.value).focus()
})
</script>

<template>
  <div ref="box" class="review" tabindex="-1">
    <p role="status">{{ says }}</p>
    <Suggestion
      v-for="one in advice ?? []"
      :key="one.name"
      :name="one.name"
      :jp="one.jp"
      :gain="gainOf(one)"
      :changes="one.changes"
      :is-open="open === one.name"
      @open="emit('act', one.name)"
      @take="take(one)"
      @keep="emit('act', 'keep', one.name)"
    />
    <p v-for="{ name, text } in yours" :key="name"><span class="yours">{{ name }}</span> {{ text }}</p>
    <p v-for="{ name, text } in left" :key="`${name} left`" class="kept">{{ name }}: {{ text }}</p>
    <p v-if="kept.length > 0" class="kept">You keep {{ kept.join(', ') }} as it is, until you turn it or press match.</p>
  </div>
</template>

<style scoped>
.review {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-12);
  overflow-y: auto;
  padding: var(--space-10);
}
/* The keyboard goes on from here, and it is no control. */
.review:focus {
  outline: none;
}
.yours {
  color: var(--you);
}
.kept {
  color: var(--dim);
}
</style>
