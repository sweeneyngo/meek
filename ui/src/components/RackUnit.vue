<script setup lang="ts">
import { computed } from 'vue'
import { FACES } from '../faces'
import type { Status, Unit } from '../types'
import type { Verdict } from '../verdict'

const props = defineProps<{ unit: Unit; verdict: Verdict; open: boolean; out: boolean }>()
const emit = defineEmits<{ show: []; flip: [] }>()

const face = computed(() => FACES[props.unit])
const LAMPS: Record<Status, string> = { ok: 'var(--match)', fix: 'var(--lamp)', unknown: 'var(--original)' }
const lamp = computed(() => (props.out ? '#6C7473' : LAMPS[props.verdict.status]))
</script>

<template>
  <section class="unit" :class="{ open }" :aria-label="face.name" :style="{ background: face.face, color: face.ink }">
    <span class="screw left" aria-hidden="true" />
    <span class="screw right" aria-hidden="true" />
    <div class="head">
      <button type="button" class="name" :aria-expanded="open" @click="emit('show')">
        <span class="lamp" aria-hidden="true" :style="{ background: lamp, boxShadow: `0 0 14px ${lamp}, inset 0 0 0 2px rgb(0 0 0 / 0.35)` }" />
        <span class="words">
          <span class="title">{{ face.name }}</span>
          <span class="word">{{ out ? 'Bypassed' : verdict.word }}</span>
        </span>
      </button>
      <button type="button" role="switch" class="switch" :aria-checked="!out" :aria-label="`${face.name} in or out`" @click="emit('flip')">
        <span class="slot" aria-hidden="true"><span class="cap" :class="{ out }" /></span>
        <span class="state">{{ out ? 'Out' : 'In' }}</span>
      </button>
    </div>
    <div v-if="open" class="body"><slot /></div>
  </section>
</template>

<style scoped>
.unit {
  position: relative;
  border-radius: 4px;
  padding: 0 clamp(14px, 1.6vw, 24px);
  display: flex;
  flex-direction: column;
}
.open {
  flex: 1 1 auto;
}
.screw {
  position: absolute;
  top: calc(var(--head) / 2 - 8px);
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--ink);
  box-shadow: inset 0 0 0 3px #8a9290;
}
.left {
  left: 15px;
}
.right {
  right: 15px;
}
.head {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: var(--head);
  padding: 0 clamp(0px, 1.8vw, 22px);
}
.name {
  flex: 1 1 0;
  min-width: 0;
  min-height: min(44px, var(--head));
  align-self: stretch;
  display: flex;
  align-items: center;
  gap: 14px;
  border: 0;
  background: transparent;
  padding: 0;
  text-align: left;
}
.lamp {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
}
.words {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 14px;
}
.title {
  font: 700 32px/1 var(--title);
}
.word {
  font-weight: 600;
  font-size: 19px;
}
.switch {
  min-height: min(44px, var(--head));
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  background: transparent;
  padding: 0 4px;
  font-weight: 700;
}
.slot {
  position: relative;
  width: 58px;
  height: 30px;
  border-radius: 6px;
  background: var(--ink);
}
.cap {
  position: absolute;
  top: 3px;
  left: 29px;
  width: 26px;
  height: 24px;
  border-radius: 4px;
  background: var(--bone);
}
.cap.out {
  left: 3px;
}
.state {
  width: 28px;
  text-align: left;
}
.body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 5px 0 12px;
}
@media (max-width: 900px) {
  .screw {
    display: none;
  }
  .head {
    padding: 6px 0;
  }
}
</style>
