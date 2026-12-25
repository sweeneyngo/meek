<script setup lang="ts">
/** The pane of the close up, which can show your settings as a mixer instead. */
import { computed } from 'vue'
import { BLOCKS } from './blocks'
import { CLOSE_UP, type DawPage, IN_DAW, labelOf } from './daw-page'
import Mixer from './parts/Mixer.vue'
import Pane from './parts/Pane.vue'
import type { Rack } from './rack'

const props = defineProps<{
  /** Without one there are no settings, and only the close up. */
  rack?: Rack | undefined
  view: DawPage
  /** The title of the close up. */
  closeUp: string
}>()
const emit = defineEmits<{ act: [verb: string, value?: string]; listen: [time: number] }>()

const shown = computed(() => (props.rack ? props.view.shown.value : CLOSE_UP))
const words = computed(() => [
  { what: CLOSE_UP, text: props.closeUp },
  { what: IN_DAW, text: IN_DAW },
])
/** What is heard: a block that is off has no plug-in, and its volume moves are not made. */
const units = computed(() => props.rack?.units.filter((u) => !props.rack?.out.value.has(u)) ?? [])
const moves = computed(() => (units.value.includes('level') ? (props.rack?.moves.value ?? []) : []))
</script>

<template>
  <Pane :title="shown === IN_DAW ? IN_DAW : closeUp" :class="{ mixing: shown === IN_DAW }" is-full>
    <template v-if="rack" #bar>
      <span class="words" role="group" aria-label="What this pane shows">
        <button v-for="{ what, text } in words" :key="what" type="button" :aria-pressed="shown === what" @click="emit('act', 'show', what)"><span>{{ text }}</span></button>
      </span>
    </template>
    <div v-if="rack && shown === IN_DAW" class="fits">
      <div class="scrolls">
        <Mixer
          :desk="rack.desk.value"
          :units="units"
          :moves="moves"
          :tips="rack.tips"
          :model-value="view.daw.value"
          :open="rack.open.value"
          @update:model-value="(id) => emit('act', 'daw', labelOf(id))"
          @update:open="(unit) => emit('act', BLOCKS[unit].name)"
          @listen="(time) => emit('listen', time)"
        />
      </div>
    </div>
    <slot v-else />
  </Pane>
</template>

<style scoped>
.words {
  display: flex;
  gap: var(--space-8);
}
button {
  position: relative;
  min-width: 0;
  height: 22px;
  padding: 0 var(--space-6);
  color: inherit;
  font: inherit;
  text-transform: inherit;
}
button span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
[aria-pressed='true'] {
  background: var(--ink);
  color: var(--bg);
}
/* Room for a thumb around each word, as around the cross of a pane. */
@media (hover: none), (max-width: 560px) {
  button::after {
    content: '';
    position: absolute;
    inset: calc(50% - 22px) 0;
  }
}
.fits {
  position: relative;
  flex: 1;
  min-height: 0;
}
.scrolls {
  padding: var(--space-10);
}
/* Beside the open block the mixer takes the room there is, and never makes the page longer. */
@media (min-width: 1080px) {
  .scrolls {
    position: absolute;
    inset: 0;
    overflow: auto;
  }
  /* Short faders, so that their numbers are on a laptop's screen with the rest. */
  .scrolls :deep(.rail) {
    height: 64px;
  }
}
</style>
