<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { clock, signed, stamp } from '../format'
import type { Song } from '../types'

const props = defineProps<{ song: Song; time: number }>()
const emit = defineEmits<{ seek: [t: number] }>()

const LEFT = 52
const RIGHT = 76
const SECT = 30
const PLOT = 190
const LANE = 34
const AXIS = 26
const LANES_TOP = SECT + PLOT + 14
const HEIGHT = LANES_TOP + 2 * LANE + 8 + AXIS
const RIDE = 1.5
const FLOOR_DB = 50

const box = ref<HTMLDivElement | null>(null)
const width = ref(900)
const hover = ref<{ t: number; px: number; py: number } | null>(null)
let observer: ResizeObserver | null = null

onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (entry) width.value = Math.max(320, entry.contentRect.width)
  })
  if (box.value) observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())

const span = computed(() => Math.max(props.song.duration, 1))
const plotW = computed(() => width.value - LEFT - RIGHT)
const x = (t: number) => LEFT + (plotW.value * t) / span.value

type Point = { start: number; end: number; orig: number; yours: number | null }
const points = computed<Point[]>(() =>
  props.song.report
    ? props.song.report.phrases.map((p) => ({ ...p }))
    : props.song.phrases.map(([start, end, orig]) => ({ start, end, orig, yours: null })),
)

const domain = computed(() => {
  const values = points.value.flatMap((p) => (p.yours === null ? [p.orig] : [p.orig, p.yours]))
  if (values.length === 0) return { lo: -6, hi: 6 }
  return { lo: Math.floor(Math.min(...values) - 1), hi: Math.ceil(Math.max(...values) + 1) }
})
const y = (v: number) => SECT + (PLOT * (domain.value.hi - v)) / (domain.value.hi - domain.value.lo)

const ticks = computed(() => {
  const { lo, hi } = domain.value
  const step = [1, 2, 3, 5, 10, 20].find((s) => (hi - lo) / s <= 6) ?? 20
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v)
  return out
})

const timeTicks = computed(() => {
  const step = [5, 10, 15, 30, 60, 120].find((s) => (span.value / s) * 70 <= plotW.value) ?? 120
  const out: number[] = []
  for (let t = 0; t <= span.value; t += step) out.push(t)
  return out
})

const sections = computed(() =>
  (props.song.report?.sections ?? props.song.sections.map(([start, end, name]) => ({ start, end, name }))).map((s, i) => ({
    ...s,
    x: x(s.start),
    w: x(s.end) - x(s.start),
    shade: i % 2 === 1,
  })),
)

const dots = (pick: (p: Point) => number | null) =>
  points.value.flatMap((p) => {
    const v = pick(p)
    return v === null ? [] : [{ x: x((p.start + p.end) / 2), y: y(v) }]
  })

const series = computed(() => {
  const out = [{ key: 'orig', label: 'original', color: 'var(--series-1)', dots: dots((p) => p.orig) }]
  if (props.song.report) out.push({ key: 'yours', label: 'yours', color: 'var(--series-2)', dots: dots((p) => p.yours) })
  return out.map((s) => ({ ...s, line: s.dots.map((d) => `${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(' ') }))
})

const endLabels = computed(() => {
  const last = points.value.at(-1)
  if (!last) return []
  const ys = series.value.map((s) => s.dots.at(-1)?.y ?? 0)
  const [a = 0, b = a] = ys
  if (ys.length === 2 && Math.abs(a - b) < 14) {
    const nudge = a >= b ? 7 : -7
    ys.splice(0, 2, (a + b) / 2 + nudge, (a + b) / 2 - nudge)
  }
  return series.value.map((s, i) => ({ ...s, y: ys[i] ?? 0, x: x((last.start + last.end) / 2) + 10 }))
})

const rides = computed(() =>
  points.value.flatMap((p) =>
    p.yours !== null && Math.abs(p.orig - p.yours) >= RIDE ? [{ x: x((p.start + p.end) / 2), y1: y(p.orig), y2: y(p.yours) }] : [],
  ),
)

const envTop = computed(() => {
  const all = [...props.song.envelope.orig, ...(props.song.envelope.yours ?? [])]
  return all.length ? Math.max(...all) : 0
})

function area(env: number[], top: number): string {
  const fps = props.song.envelope.fps
  const cols = Math.max(1, Math.floor(plotW.value / 2))
  const base = top + LANE - 4
  const pts: string[] = []
  for (let c = 0; c <= cols; c++) {
    const a = Math.floor(((c / cols) * span.value - span.value / cols / 2) * fps)
    const b = Math.ceil(((c / cols) * span.value + span.value / cols / 2) * fps)
    let peak = -Infinity
    for (let i = Math.max(0, a); i < Math.min(env.length, b); i++) peak = Math.max(peak, env[i] ?? -Infinity)
    const h = Math.min(1, Math.max(0, (peak - (envTop.value - FLOOR_DB)) / FLOOR_DB))
    pts.push(`${(LEFT + (plotW.value * c) / cols).toFixed(1)},${(base - h * (LANE - 8)).toFixed(1)}`)
  }
  return `M${LEFT},${base} L${pts.join(' L')} L${LEFT + plotW.value},${base} Z`
}

const lanes = computed(() => {
  const out = [{ label: 'Original vocal', short: 'orig', color: 'var(--series-1)', top: LANES_TOP, d: area(props.song.envelope.orig, LANES_TOP) }]
  const yours = props.song.envelope.yours
  if (yours) out.push({ label: 'Your vocal', short: 'yours', color: 'var(--series-2)', top: LANES_TOP + LANE, d: area(yours, LANES_TOP + LANE) })
  return out
})

const playX = computed(() => x(Math.min(props.time, span.value)))

function timeAt(e: MouseEvent): number | null {
  const svg = e.currentTarget
  if (!(svg instanceof SVGSVGElement)) return null
  const r = svg.getBoundingClientRect()
  const t = ((e.clientX - r.left - LEFT) / plotW.value) * span.value
  return t < 0 || t > span.value ? null : t
}

function move(e: MouseEvent) {
  const t = timeAt(e)
  const r = box.value?.getBoundingClientRect()
  hover.value = t === null || !r ? null : { t, px: e.clientX - r.left, py: e.clientY - r.top }
}

function click(e: MouseEvent) {
  const t = timeAt(e)
  if (t !== null) emit('seek', t)
}

const tip = computed(() => {
  const h = hover.value
  if (!h) return null
  const p = points.value.find((q) => q.start <= h.t && h.t <= q.end)
  const sec = sections.value.find((s) => s.start <= h.t && h.t < s.end)
  const lines = [`${sec ? `${sec.name} · ` : ''}${stamp(h.t)}`]
  if (p) {
    lines.push(`original ${signed(p.orig)} dB`)
    if (p.yours !== null) lines.push(`yours ${signed(p.yours)} dB`, `ride ${signed(p.orig - p.yours)} dB`)
  }
  const flip = h.px > width.value - 170
  return { lines, left: flip ? h.px - 160 : h.px + 14, top: Math.max(0, h.py - 10) }
})

const showTable = ref(false)
</script>

<template>
  <div ref="box" class="chart">
    <div class="legend">
      <span v-for="s in series" :key="s.key" :style="{ '--c': s.color }">{{ s.label }}</span>
      <span class="hint muted">dB of vocal above (+) or below (−) the inst<template v-if="song.report">, yours after the level change</template></span>
    </div>
    <svg
      :viewBox="`0 0 ${width} ${HEIGHT}`"
      :width="width"
      :height="HEIGHT"
      role="img"
      :aria-label="`Per-phrase vocal level against the instrumental for ${song.name}`"
      @mousemove="move"
      @mouseleave="hover = null"
      @click="click"
    >
      <g v-for="s in sections" :key="`${s.start}`">
        <rect v-if="s.shade" :x="s.x" :y="SECT" :width="s.w" :height="PLOT" class="shade" />
        <rect :x="s.x + 1" y="4" :width="Math.max(0, s.w - 2)" :height="SECT - 10" rx="6" class="sect" />
        <text v-if="s.w >= 7 * s.name.length + 12" :x="s.x + 8" :y="SECT - 11" class="sect-label">{{ s.name }}</text>
      </g>
      <g v-for="v in ticks" :key="v">
        <line :x1="LEFT" :x2="LEFT + plotW" :y1="y(v)" :y2="y(v)" :class="v === 0 ? 'zero' : 'grid'" />
        <text :x="LEFT - 8" :y="y(v) + 4" text-anchor="end" class="tick">{{ v > 0 ? `+${v}` : v === 0 ? '0' : `−${-v}` }}</text>
      </g>
      <line v-for="r in rides" :key="`r${r.x}`" :x1="r.x" :x2="r.x" :y1="r.y1" :y2="r.y2" class="ride" />
      <g v-for="s in series" :key="s.key">
        <polyline :points="s.line" fill="none" :stroke="s.color" stroke-width="2" stroke-linejoin="round" />
        <circle v-for="(d, i) in s.dots" :key="i" :cx="d.x" :cy="d.y" :r="s.key === 'orig' ? 5 : 3.5" :fill="s.color" class="dot" />
      </g>
      <text v-for="l in endLabels" :key="`l${l.key}`" :x="l.x" :y="l.y + 4" class="end-label">{{ l.label }}</text>
      <g v-for="lane in lanes" :key="lane.label">
        <rect :x="LEFT" :y="lane.top" :width="plotW" :height="LANE - 4" rx="4" class="lane" />
        <path :d="lane.d" :fill="lane.color" opacity="0.55" />
        <text :x="LEFT - 8" :y="lane.top + LANE / 2 + 2" text-anchor="end" class="tick">{{ lane.short }}</text>
      </g>
      <text v-for="t in timeTicks" :key="`t${t}`" :x="x(t)" :y="HEIGHT - 8" text-anchor="middle" class="tick">{{ clock(t) }}</text>
      <line v-if="hover" :x1="x(hover.t)" :x2="x(hover.t)" y1="4" :y2="HEIGHT - AXIS" class="cross" />
      <line :x1="playX" :x2="playX" y1="0" :y2="HEIGHT - AXIS + 4" class="playhead" />
      <circle :cx="playX" cy="3" r="4" class="playhead-knob" />
    </svg>
    <div v-if="tip" class="tip" :style="{ left: `${tip.left}px`, top: `${tip.top}px` }">
      <div v-for="(l, i) in tip.lines" :key="i" :class="{ strong: i === 0 }">{{ l }}</div>
    </div>
    <button class="table-toggle" type="button" @click="showTable = !showTable">
      {{ showTable ? 'Hide' : 'Show' }} the phrase table
    </button>
    <table v-if="showTable">
      <thead>
        <tr>
          <th>Phrase</th>
          <th>Original</th>
          <th v-if="song.report">Yours</th>
          <th v-if="song.report">Ride</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in points" :key="p.start" @click="emit('seek', p.start)">
          <td>{{ stamp(p.start) }}–{{ stamp(p.end) }}</td>
          <td>{{ signed(p.orig) }}</td>
          <td v-if="song.report">{{ signed(p.yours) }}</td>
          <td v-if="song.report">{{ p.yours === null ? '' : signed(p.orig - p.yours) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.chart {
  position: relative;
  width: 100%;
  min-width: 0;
}
svg {
  display: block;
  cursor: pointer;
  user-select: none;
}
.legend {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  font-size: 13px;
  margin-bottom: 6px;
}
.legend span:not(.hint)::before {
  content: '';
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 6px;
  background: var(--c);
}
.shade {
  fill: var(--sunken);
}
.sect {
  fill: var(--sunken);
  stroke: var(--line);
}
.sect-label {
  fill: var(--ink);
  font-size: 12px;
  font-weight: 600;
}
.grid {
  stroke: var(--line);
}
.zero {
  stroke: var(--axis);
}
.tick {
  fill: var(--ink-2);
  font-size: 11px;
}
.end-label {
  fill: var(--ink);
  font-size: 12px;
}
.dot {
  stroke: var(--card);
  stroke-width: 2;
}
.ride {
  stroke: var(--ink-2);
  stroke-width: 2;
  stroke-dasharray: 2 3;
}
.lane {
  fill: var(--sunken);
}
.cross {
  stroke: var(--axis);
}
.playhead {
  stroke: var(--ink);
  stroke-width: 2;
}
.playhead-knob {
  fill: var(--ink);
}
.tip {
  position: absolute;
  pointer-events: none;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 13px;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.14);
  white-space: nowrap;
  z-index: 2;
}
.strong {
  font-weight: 650;
}
.table-toggle {
  border: none;
  background: none;
  color: var(--ink);
  text-decoration: underline;
  font-weight: 600;
  font-size: 13px;
  padding: 4px 0;
  cursor: pointer;
}
table {
  border-collapse: collapse;
  font-size: 13px;
}
td,
th {
  padding: 3px 12px 3px 0;
  text-align: right;
}
th {
  color: var(--ink-2);
  font-weight: 600;
}
td:first-child,
th:first-child {
  text-align: left;
}
tbody tr {
  cursor: pointer;
}
tbody tr:hover {
  background: var(--sunken);
}
</style>
