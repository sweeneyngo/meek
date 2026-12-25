<script lang="ts">
import { reactive } from 'vue'
import type { Part } from './part'

export type BlockAction = { name: string; isMain?: boolean; onPick: () => void }

export type BlockInfoProps = {
  /** Its short name, as it is typed. */
  name: string
  jp?: string | undefined
  title: string
  /** The job this one has. */
  about?: string | undefined
  /** `match` first. */
  actions?: readonly BlockAction[] | undefined
}

/** `comp 圧縮 Compressor: evens out words` */
const LINE = /^(?<name>\S+) (?<jp>\S+) (?<title>[^:]+): (?<about>.+)$/

export const part: Part = {
  about: 'What a block is, and what you can do with it. It stands beside the block’s picture.',
  start: 'pane block\n  blockinfo comp 圧縮 Compressor: evens out words',
  read(rest) {
    const { name, jp, title, about } = LINE.exec(rest)?.groups ?? {}
    if (name === undefined || title === undefined) return 'blockinfo comp 圧縮 Compressor: evens out words'
    const power = reactive({ name: 'turn off', onPick: () => void (power.name = power.name === 'turn off' ? 'turn on' : 'turn off') })
    return { name, jp, title, about, actions: [{ name: 'match', isMain: true, onPick: () => undefined }, power] }
  },
}
</script>

<script setup lang="ts">
defineProps<BlockInfoProps>()
</script>

<template>
  <div class="info">
    <div class="name">{{ name }}</div>
    <div class="about">
      <div class="title"><span v-if="jp" class="jp" lang="ja">{{ jp }}</span> {{ title }}</div>
      <div v-if="about" class="text">{{ about }}</div>
    </div>
    <span class="rest" />
    <div v-if="actions" class="actions" role="group" :aria-label="`What to do with ${name}`">
      <button v-for="action in actions" :key="action.name" type="button" :class="{ main: action.isMain }" @click="action.onPick()">{{ action.name }}</button>
    </div>
  </div>
</template>

<style scoped>
/* It is as high as what it stands beside, and never makes that higher. */
.info {
  flex: none;
  width: 188px;
  min-height: 116px;
  contain: size;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.name {
  flex: none;
  color: var(--you);
  font: var(--title-weight) var(--title-width) calc(var(--title-size) * 1.5) / 28px var(--title-font);
  text-transform: uppercase;
}
/* What has no room goes to a second column, which is out of sight. The actions stay. */
.about {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-flow: column wrap;
  overflow: hidden;
}
.about > div {
  width: 100%;
}
.title {
  color: var(--dim);
  line-height: 20px;
}
.jp {
  font-family: var(--jp-font);
}
.text {
  padding-top: var(--space-6);
}
.rest {
  flex: 1 1 0;
}
.actions {
  flex: none;
  display: grid;
  grid-template-columns: 1fr 1fr;
  border: var(--edge) solid var(--bar);
  border-top-width: var(--menu-top);
}
button {
  min-height: 26px;
  padding: 0 var(--space-8);
  text-align: left;
}
.main {
  color: var(--you);
}
</style>
