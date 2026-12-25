<script lang="ts">
import { drawnBlock } from './drawn-blocks'
import type { Part } from './part'

export const part: Part = {
  about: 'One step of the chain: its name, what it does, how it compares with the original, and its main setting.',
  start: 'row\n  block eq dull\n  block [comp] uneven\n  block verb match\n  block echo off',
  read(rest) {
    const [, on, off = '', word = ''] = /^(?:\[(\w+)\]|(\w+))(?: (.+))?$/.exec(rest) ?? []
    const block = drawnBlock(on ?? off, word)
    return block ? { ...block, modelValue: on !== undefined } : 'block [comp] uneven'
  },
  write: (rest, picked) => rest.replace(/^\[?(\w+)\]?/, picked === true ? '[$1]' : '$1'),
}
</script>

<script setup lang="ts">
import { type Block, toneOf } from './stamps'
import Picture from './Picture.vue'
import { useLook, wear } from './wear'

/** `modelValue` says whether it is the open one, and `isRow` is for a chain that runs from top to bottom. */
defineProps<Block & { modelValue?: boolean; isRow?: boolean }>()
/** Also when it is open already: whoever listens may go there. */
defineEmits<{ 'update:modelValue': [isOpen: true]; flip: [] }>()
/** Its picture is small, so its dots are finer than those around it. */
const around = useLook()
wear(() => ({ dots: Math.max(2, around.value.dots - 1) }))
</script>

<template>
  <div class="block" :class="{ off: !isOn, lying: isRow }">
    <button type="button" class="open" :aria-label="[`open ${name}`, value, word].filter(Boolean).join(', ')" :aria-pressed="modelValue" @click="$emit('update:modelValue', true)">
      <span class="frame">
        <span class="name">{{ name }}</span>
        <span class="body">
          <span class="picture"><Picture :paint="paint" :label="name" /></span>
          <span class="says">
            <span class="word" :style="{ color: `var(--${toneOf(word)})` }">{{ word }}</span>
            <span class="foot"><span class="jp" lang="ja">{{ jp }}</span><span class="value">{{ value }}</span></span>
          </span>
        </span>
      </span>
    </button>
    <button type="button" class="power" role="switch" :aria-checked="isOn" :aria-label="`switch ${name} on or off`" @click="$emit('flip')"><span /></button>
  </div>
</template>

<style scoped>
.block {
  --cut: 13px;
  --cut-inside: 12px;
  position: relative;
  flex: 1 1 0;
  min-width: 104px;
  max-width: 164px;
  height: 100%;
  min-height: 112px;
  display: flex;
}
.open {
  flex: 1;
  min-width: 0;
  display: flex;
  text-align: left;
}
.open[aria-pressed='true'] {
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--ink);
}
/* Around the ring that says chosen, not on it. */
.open[aria-pressed='true']:focus-visible {
  outline-offset: 4px;
}
.frame {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 0 var(--edge) var(--edge);
  background: var(--bar);
  color: var(--on-bar);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%);
}
.off .frame {
  background: var(--line);
}
.off .frame,
.off .power {
  color: var(--ink);
}
.name {
  flex: none;
  height: var(--title-bar);
  padding: 0 24px 2px 5px;
  overflow: hidden;
  font: var(--title-weight) var(--title-width) var(--title-size) / 22px var(--title-font);
  text-transform: uppercase;
}
.body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--ink);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--cut-inside)), calc(100% - var(--cut-inside)) 100%, 0 100%);
}
.open:hover .body {
  box-shadow: inset 0 0 0 var(--edge) var(--ink);
}
.picture {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 12px;
  margin: 5px 6px 2px;
}
.picture canvas {
  position: absolute;
  height: 100%;
}
.says {
  container-type: inline-size;
}
.word {
  min-height: var(--text-line);
  padding: 0 var(--space-6);
  white-space: normal;
  /* A part of a song may have a name of any length. */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.foot {
  display: flex;
  justify-content: space-between;
  gap: var(--space-6);
  padding: 0 14px 3px var(--space-6);
}
.jp {
  color: var(--dim);
}
@container (max-width: 112px) {
  .jp {
    display: none;
  }
}
.power {
  position: absolute;
  top: 0;
  right: 0;
  width: 24px;
  height: var(--title-bar);
  display: grid;
  place-items: center;
  color: var(--on-bar);
}
.power span {
  width: 10px;
  height: 10px;
  border: var(--edge) solid currentColor;
  background: currentColor;
}
.off .power span {
  background: none;
}

/* A row for a thumb: the name in front, and the switch at the end as large as a thumb needs it. It isn't called `row`, because the row around a drawn block is. */
.lying {
  max-width: none;
  min-height: 60px;
}
.lying .frame {
  flex-direction: row;
  padding: var(--edge);
  clip-path: none;
}
.lying .name {
  flex: 0 0 84px;
  height: auto;
  align-self: center;
  padding: 0 0 0 var(--space-6);
}
.lying .body {
  flex-direction: row;
  align-items: center;
  padding-right: 44px;
  clip-path: none;
}
.lying .picture {
  align-self: stretch;
  min-width: 24px;
  margin: 6px;
}
/* Without room, `too quiet` takes two lines before the picture goes. */
.lying .says {
  flex: 0 1 12ch;
}
.lying .word,
.lying .foot {
  padding: 0;
}
.lying .jp {
  display: none;
}
.lying .value {
  color: var(--dim);
}
.lying .power {
  inset: 0 0 0 auto;
  width: 44px;
  height: auto;
  color: var(--ink);
}
</style>
