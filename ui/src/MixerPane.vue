<script setup lang="ts">
/** Your settings as a mixer, in the DAW you mix in. */
import { computed, nextTick, ref, watch } from 'vue'
import { BLOCKS } from './blocks'
import { type DawPage, labelOf } from './daw-page'
import Mixer from './parts/Mixer.vue'
import type { Rack } from './rack'

const props = defineProps<{ rack: Rack; view: DawPage }>()
const emit = defineEmits<{ act: [verb: string, value?: string]; listen: [time: number] }>()

/** What is heard: a block that is off has no plug-in, and its volume moves are not made. */
const units = computed(() => props.rack.units.filter((u) => !props.rack.out.value.has(u)))
const moves = computed(() => (units.value.includes('level') ? props.rack.moves.value : []))

const box = ref<HTMLElement | null>(null)
/** Under the strips, the open plug-in can be below the edge of the box. Only the box moves, never the page. */
async function reveal() {
  await nextTick()
  const around = box.value
  const plugin = around?.querySelector?.('.desk > :last-child')
  if (!around || !plugin) return
  const [outer, own] = [around.getBoundingClientRect(), plugin.getBoundingClientRect()]
  const [top, bottom] = [own.top - outer.top, own.bottom - outer.bottom]
  around.scrollTop += Math.max(Math.min(top, bottom), 0) + Math.min(Math.max(top, bottom), 0)
}
watch(() => props.rack.open.value, reveal)
/** Also a press on the strip that is open already. */
function onPress({ target }: Event) {
  if (target instanceof Element && target.closest('.strips button')) void reveal()
}
</script>

<template>
  <div class="fits">
    <div ref="box" class="scrolls" @click="onPress">
      <Mixer
        :desk="rack.desk.value"
        :units="units"
        :moves="moves"
        :tips="rack.tips"
        :model-value="view.daw.value"
        :open="rack.open.value"
        @update:model-value="(id) => emit('act', 'daw', labelOf(id))"
        @update:open="(unit) => unit && emit('act', BLOCKS[unit].name)"
        @listen="(time) => emit('listen', time)"
      />
    </div>
  </div>
</template>

<style scoped>
.fits {
  flex: 1;
  min-height: 0;
}
.scrolls {
  padding: var(--space-10);
}
/* Beside the open block the mixer takes the room there is, and never makes the page longer. */
@media (min-width: 1080px) {
  .fits {
    position: relative;
  }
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
