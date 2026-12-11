<script setup lang="ts">
import type { SongSummary } from '../types'
import Icon from './Icon.vue'

defineProps<{ songs: SongSummary[]; selected: string | null; canAdd: boolean }>()
const emit = defineEmits<{ select: [name: string]; add: [] }>()
</script>

<template>
  <section class="card">
    <header><h2>Songs</h2></header>
    <div class="body">
      <ul>
        <li v-for="s in songs" :key="s.name">
          <button type="button" class="song" :class="{ on: s.name === selected }" :aria-current="s.name === selected" @click="emit('select', s.name)">
            <span class="name">{{ s.name }}</span>
            <span v-if="s.fixes === null" class="state muted">Not checked yet</span>
            <span v-else-if="s.fixes === 0" class="state good"><Icon name="check" :size="14" /> Matches the original</span>
            <span v-else class="state warn"><Icon name="alert" :size="14" /> {{ s.fixes }} {{ s.fixes === 1 ? 'change' : 'changes' }}</span>
          </button>
        </li>
      </ul>
    </div>
    <footer v-if="canAdd">
      <button class="btn" type="button" @click="emit('add')"><Icon name="plus" /> Add a song</button>
    </footer>
  </section>
</template>

<style scoped>
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.song {
  width: 100%;
  text-align: left;
  border: 2px solid transparent;
  background: none;
  border-radius: 12px;
  padding: 8px 10px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
}
.song:hover {
  background: var(--sunken);
}
.song.on {
  border-color: var(--primary);
  background: var(--sunken);
}
.name {
  font-weight: 650;
  overflow-wrap: anywhere;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
}
.good {
  color: var(--good-ink);
}
.warn {
  color: var(--warn-ink);
}
@media (max-width: 800px) {
  ul {
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 4px;
  }
  li {
    flex: none;
    max-width: 70vw;
  }
}
</style>
