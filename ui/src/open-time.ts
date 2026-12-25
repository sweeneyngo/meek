/** The editors with one row of knobs, and a picture to take hold of: compressor, reverb, delay and level. */
import { computed, ref } from 'vue'
import { clock as minutes } from './format'
import { clamp, place, valueAt } from './knobs'
import { type Body, type Hands, flagged } from './open-hands'
import * as curves from './parts/curves'
import type { EditorProps } from './parts/Editor.vue'

/** The seconds of the song a compressor's picture shows. */
const PAGE = 6

/** Three numbers along the bottom, `from` seconds in. One near the edge stops at its place, so as not to run out. */
const quarters = (span: number, label: (s: number) => string, from = 0) =>
  [1, 2, 3].map((i) => {
    const at = i / 4 + from / span
    return { at, label: label((i * span) / 4), ends: at > 0.75 }
  })
const marked = (range: curves.Range, all: number[]) => all.map((db) => ({ at: curves.upOf(range)(db), label: `${db} dB` })).filter(({ at }) => at > 0.15 && at < 0.95)

export function compBlock(hands: Hands): () => Body {
  const { rack, clock } = hands
  /** Which page of the song is on screen. On its own, so that a picture is only drawn again when the page turns. */
  const page = computed(() => Math.floor(clock.time() / PAGE))
  const paint = computed(() => {
    const { heard, cut } = rack.played.value
    const from = page.value * PAGE * 100
    return curves.compPaint({ heard, cut, original: rack.original, threshold: rack.desk.value.comp.threshold, from, to: from + PAGE * 100 })
  })
  /** The page a press started on, so that a drag to its edge doesn't run on through the song. */
  let pressed = 0
  return () => {
    const range = curves.compRange(rack.played.value.heard)
    const start = page.value * PAGE
    return {
      plot: {
        paint: paint.value,
        label: `${PAGE} seconds of the song: how loud you and the original are, the threshold, and what is turned down.`,
        ink: 'turned down',
        axis: [1.5, 3, 4.5].map((s) => ({ at: s / PAGE, label: minutes(start + s) })),
        scale: marked(range, Array.from({ length: 9 }, (_, i) => -12 * i)),
        head: (clock.time() - start) / PAGE,
        onSeek: (to, isNew) => {
          if (isNew) pressed = start
          clock.seek(pressed + Math.min(to * PAGE, PAGE - 0.01))
        },
        ...flagged(hands, [{ knob: 'threshold', way: 'up', at: curves.upOf(range), value: (up) => curves.dbAt(range, up) }]),
      },
      knobs: hands.knobs(),
    }
  }
}

export function reverbBlock(hands: Hands): () => Body {
  const { rack } = hands
  const reading = (key: string, whose: 'orig' | 'yours') => rack.played.value.report.space.find((row) => row.key === key)?.[whose] ?? null
  const tail = (whose: 'orig' | 'yours') => ({ level: reading('tail_early', whose), decay: reading('tail_rt60', whose) ?? 1.5 })
  /** The seconds the picture is wide: the original's tail, meek's and your own all fit. */
  const fits = computed(() => clamp(Math.ceil(1.25 * Math.max(tail('orig').decay, rack.marks.value.room.decay, rack.desk.value.room.decay)), 2, 10))
  /** It holds still while something in it is dragged. */
  const still = ref<number | null>(null)
  const span = computed(() => still.value ?? fits.value)
  const paint = computed(() => curves.tailPaint({ you: tail('yours'), original: tail('orig'), span: span.value }))
  return () => {
    const flags = flagged(hands, [
      { knob: 'send', way: 'up', at: curves.upOf(curves.TAILS), value: (up) => curves.dbAt(curves.TAILS, up) },
      { knob: 'decay', way: 'across', at: (v) => (curves.WORD + v) / span.value, value: (x) => x * span.value - curves.WORD },
    ])
    return {
      plot: {
        paint: paint.value,
        label: 'How each voice fades after a word stops.',
        ink: 'the word',
        axis: quarters(span.value, (s) => `${s} s`, curves.WORD),
        scale: marked(curves.TAILS, [-12, -24, -36]),
        ...flags,
        onGrab: (name) => {
          still.value = span.value
          flags.onGrab(name)
        },
        onEnd: () => (still.value = null),
      },
      knobs: hands.knobs(),
    }
  }
}

export function delayBlock(hands: Hands): () => Body {
  const { rack } = hands
  const paint = computed(() => curves.echoPaint({ you: rack.desk.value.delay, original: rack.played.value.report.delay.orig }))
  const range = curves.REPEATS
  return () => ({
    plot: {
      paint: paint.value,
      label: 'A word, and when its repeats come and how loud they are, yours and the original’s.',
      ink: 'the word',
      axis: quarters(curves.ECHOES, (s) => `${s} s`),
      scale: marked(range, [-12, -24, -36]),
      ...flagged(hands, [
        { knob: 'echo', way: 'up', at: curves.upOf(range), value: (up) => curves.dbAt(range, up) },
        { knob: 'ms', way: 'across', at: (v) => v / 1000 / curves.ECHOES, value: (x) => x * curves.ECHOES * 1000 },
      ]),
    },
    knobs: hands.knobs(),
  })
}

/** Volume moves are on or off as a whole, and only there when meek would make any. */
function moves({ rack, turn }: Hands): EditorProps['styles'] {
  if (!rack.marks.value.riding && !rack.desk.value.riding) return undefined
  return {
    label: 'volume moves',
    items: ['on', 'off'],
    modelValue: rack.desk.value.riding ? 'on' : 'off',
    'onUpdate:modelValue': (picked) => turn({ ...rack.desk.value, riding: picked === 'on' }, `moves ${picked}`),
  }
}

export function levelBlock(hands: Hands): () => Body {
  const { rack, clock, scale } = hands
  const seconds = Math.max(1, rack.original.length / 100)
  const paint = computed(() => curves.linesPaint({ phrases: rack.played.value.report.phrases, seconds }))
  return () => ({
    plot: {
      paint: paint.value,
      label: 'How loud each sung line is over the song, yours and the original’s.',
      axis: quarters(seconds, minutes),
      head: clock.time() / seconds,
      onSeek: (to) => clock.seek(to * seconds),
      ...flagged(hands, [{ knob: 'level', way: 'up', at: (v) => place(scale('level'), v), value: (up) => valueAt(scale('level'), up) }]),
    },
    styles: moves(hands),
    knobs: hands.knobs(),
  })
}
