<script setup lang="ts">
import { UNITS } from '../desk'
import { FACES } from '../faces'
import { KNOBS_OF } from '../knobs'
</script>

<template>
  <!-- The rack before it has a song: every lamp out, every knob down. -->
  <div class="dark" aria-hidden="true">
    <div v-for="u in UNITS" :key="u" class="unit" :style="{ background: FACES[u].face, color: FACES[u].ink }">
      <span class="lamp" />
      <span class="title">{{ FACES[u].name }}</span>
      <span v-for="k in KNOBS_OF[u]" :key="k" class="knob" />
    </div>
  </div>
</template>

<style scoped>
.dark {
  display: grid;
  gap: 6px;
  padding: 10px;
  border-radius: 10px;
  background: var(--ink);
}
.unit {
  display: flex;
  align-items: center;
  gap: clamp(7px, 2vw, 12px);
  min-height: 54px;
  padding: 0 clamp(10px, 3vw, 18px);
  border-radius: 4px;
}
.lamp {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #6c7473;
  box-shadow: inset 0 0 0 2px rgb(0 0 0 / 0.35);
}
.title {
  flex: 1;
  font: 700 30px/1 var(--title);
}
.knob {
  width: clamp(26px, 7vw, 32px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: linear-gradient(var(--bone), var(--bone)) 50% 4px / 3px 10px no-repeat #2b2f33;
  box-shadow: 0 0 0 3px var(--ink);
  rotate: -135deg;
}
</style>
