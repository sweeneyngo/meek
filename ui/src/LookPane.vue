<script setup lang="ts">
/** Two panes of tiles: every theme, or every pair of typefaces with what the pictures are woven from. A press is the command, as anywhere. */
import { onMounted, useTemplateRef } from 'vue'
import type { Line } from './line'
import ThemeTile from './parts/ThemeTile.vue'
import TypeTile from './parts/TypeTile.vue'
import Words from './parts/Words.vue'

const props = defineProps<{ what: 'color' | 'type'; line: Pick<Line, 'act' | 'control'> }>()
const { act, control } = props.line
const [theme, font, dither, dots] = [control('theme'), control('font'), control('dither'), control('dots')]

/** In a low window the one you wear may be further down. */
const tiles = useTemplateRef<HTMLElement>('tiles')
onMounted(() => tiles.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }))
</script>

<template>
  <div v-if="what === 'color'" ref="tiles" class="tiles themes" role="group" aria-label="theme">
    <ThemeTile v-for="one in theme.items" :key="one" :theme="one" :model-value="theme.modelValue === one" @update:model-value="act('theme', one)" />
  </div>
  <template v-else>
    <div ref="tiles" class="tiles faces" role="group" aria-label="typefaces">
      <TypeTile v-for="one in font.items" :key="one" :faces="one" :model-value="font.modelValue === one" @update:model-value="act('font', one)" />
    </div>
    <div class="weave">
      <Words v-bind="dither" label="dither" />
      <Words v-bind="dots" label="dot size" />
    </div>
  </template>
</template>

<style scoped>
/* What has no room scrolls. The ring around the chosen one is inside the frame. */
.tiles {
  flex: 0 1 auto;
  min-height: 0;
  display: grid;
  gap: var(--space-6);
  align-content: start;
  padding: var(--space-10);
  overflow-y: auto;
  /* With the ring around it. */
  scroll-padding: var(--space-6);
}
/* Eight letters are the longest name. */
.themes {
  grid-template-columns: repeat(auto-fill, minmax(calc(8ch + 56px), 1fr));
}
.faces {
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
}
/* Always in view, under tiles that scroll. */
.weave {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-16);
  padding: var(--space-4) var(--space-10) var(--space-6);
}
</style>
