/** An EQ's editor: its bands on the picture and in their cards. */
import { computed } from 'vue'
import { KINDS, bandWords, db, has, hz, shownBand } from './blocks'
import { q, widthOf } from './daw'
import { clean, cuts, flat, isDoing } from './desk'
import { BANDS } from './kinds/bands'
import { KNOBS, clamp, place, valueAt } from './knobs'
import { type Body, type Hands, numberAt, stepped } from './open-hands'
import type { BandNumber, BandWhat } from './parts/Band.vue'
import * as curves from './parts/curves'
import type { EditorBand, EditorKnob } from './parts/Editor.vue'
import type { PlotPoint } from './parts/Plot.vue'
import { across, freqAt } from './pictures'
import type { Band } from './types'

/** meek's bands that do something. */
const doing = (bands: readonly Band[]) => bands.filter(isDoing)

/** A bell keeps its Q where it goes, so its width in octaves follows. */
const movedTo = (b: Band, freq: number): Band => ({ ...b, freq, bw: b.kind === 'bell' ? widthOf(q(b, 1), freq) : b.bw })

/** How far apart two bands are: by their frequencies, and much further if they differ in kind. */
const apart = (a: Band, b: Band) => Math.abs(Math.log(a.freq / b.freq)) + (a.kind === b.kind ? 0 : 10)

/** Which of meek's bands each band stands for: the nearest of its kind, then the nearest of those left. */
export function pairs(bands: readonly Band[], meek: readonly Band[]): (Band | undefined)[] {
  const left = new Set(doing(meek))
  const all = bands.flatMap((band, i) => [...left].map((m) => ({ i, m, far: apart(band, m) }))).toSorted((a, b) => a.far - b.far)
  const to: (Band | undefined)[] = bands.map(() => undefined)
  for (const { i, m } of all) {
    if (to[i] === undefined && left.delete(m)) to[i] = m
  }
  return to
}

/** A number of a band: where it stands on its scale, how it is set and read, and how far an arrow takes it. */
type Setting = { scale: { lo: number; hi: number; log?: boolean }; get: (b: Band) => number; set: (b: Band, v: number) => Band; show: (v: number) => string; step: (v: number, by: number) => number }
const NUMBERS: Record<BandWhat, Setting> = {
  freq: { scale: KNOBS.freq.scale, get: (b) => b.freq, set: movedTo, show: hz, step: (v, by) => v * 1.03 ** by },
  q: { scale: { lo: 0.3, hi: 8, log: true }, get: (b) => q(b, 1), set: (b, v) => ({ ...b, bw: widthOf(v, b.freq) }), show: (v) => v.toFixed(2), step: (v, by) => v * 1.05 ** by },
  gain: { scale: KNOBS.gain.scale, get: (b) => b.gain, set: (b, gain) => ({ ...b, gain }), show: db, step: (v, by) => v + 0.5 * by },
}
const inside = (what: BandWhat, v: number) => clamp(v, NUMBERS[what].scale.lo, NUMBERS[what].scale.hi)

/** A band of meek's kind. A cut comes with its corner: where another band stood, it could take most of the voice away. */
const ofKind = (b: Band, meek: Band): Band => (cuts(meek.kind) ? meek : { ...b, kind: meek.kind })

/** Where meek would have a number of a band. A cut only goes to where meek has the same cut, or it could take the whole voice away. */
function goalOf(one: Band, goal: Band | undefined, what: BandWhat): number | undefined {
  const isMeant = goal !== undefined && has(goal, what) && (goal.kind === one.kind || !cuts(one.kind))
  return isMeant ? NUMBERS[what].get(goal) : undefined
}

/** What can be done to the bands, whether by their squares or by their cards. */
function bandsOf({ rack, turn, kept }: Hands) {
  const at = (i: number) => rack.desk.value.eq[i]
  /** Where the hand has a number of a band, which is finer than it reads. */
  const turned = (i: number, what: BandWhat, band: Band) => kept.of(`${i}:${what}`, NUMBERS[what].get(band), NUMBERS[what].show)
  function set(i: number, what: BandWhat, v: number) {
    const next = inside(what, v)
    kept.keep(`${i}:${what}`, next)
    change(i, (band) => NUMBERS[what].set(band, next))
  }
  const put = (eq: Band[], typed: string) => turn({ ...rack.desk.value, eq }, typed)
  function change(i: number, to: (band: Band) => Band) {
    const was = at(i)
    if (!was) return
    rack.band.value = i
    const next = clean(to(was))
    put(rack.desk.value.eq.map((band, j) => (i === j ? next : band)), `${i + 1} ${shownBand(next)}`)
  }
  return {
    at,
    change,
    set,
    turned,
    drop: (i: number) => {
      if (rack.desk.value.eq.length < 2) return
      rack.band.value = Math.max(0, i - 1)
      put(rack.desk.value.eq.filter((_, j) => j !== i), `- ${i + 1}`)
    },
    add: (band: Band) => {
      const { eq } = rack.desk.value
      if (eq.length >= BANDS) return
      put([...eq, band], `+ ${shownBand(band)}`)
      rack.band.value = eq.length
    },
  }
}
type Bands = ReturnType<typeof bandsOf>

/** `goal` is where meek would have this band. Nothing when meek can't tell. */
function card(hands: Hands, bands: Bands, { one, i, goal }: { one: Band; i: number; goal: Band | undefined }): EditorBand {
  const { rack, type } = hands
  /** The band as it is typed, with one of its numbers picked out. */
  function typing(what: BandWhat) {
    const [words, typed] = [bandWords(one), `${i + 1} ${shownBand(one)}`]
    type?.(typed, numberAt(words[what], typed.indexOf(words[what], String(i + 1).length)))
  }
  const where = (what: BandWhat) => place(NUMBERS[what].scale, bands.turned(i, what, one))
  function number(what: BandWhat): BandNumber {
    const { get, show } = NUMBERS[what]
    const [text, meek] = [show(get(one)), goalOf(one, goal, what)]
    const target = meek === undefined ? undefined : show(meek)
    return { at: where(what), text, target: target === text ? undefined : target }
  }
  return {
    key: i,
    n: i + 1,
    modelValue: one.kind,
    items: KINDS,
    freq: number('freq'),
    q: has(one, 'q') ? number('q') : null,
    gain: has(one, 'gain') ? number('gain') : null,
    isChosen: rack.band.value === i,
    kindTarget: goal && goal.kind !== one.kind ? goal.kind : undefined,
    onDrop: rack.desk.value.eq.length > 1 ? () => bands.drop(i) : undefined,
    'onUpdate:modelValue': (picked) => bands.change(i, (b) => ({ ...b, kind: KINDS.find((kind) => kind === picked) ?? b.kind })),
    onPick: () => (rack.band.value = i),
    ...(type ? { onType: typing } : {}),
    onGrab: (what) => hands.grab([where(what), 0]),
    onTurn: (what, travel) => {
      const from = hands.held()?.[0]
      if (from !== undefined) bands.set(i, what, valueAt(NUMBERS[what].scale, from + travel))
    },
    onCancel: hands.giveBack,
    onStep: (what, by) => {
      const now = bands.at(i)
      if (now) bands.set(i, what, NUMBERS[what].step(bands.turned(i, what, now), by))
    },
    onTake: (what) => {
      if (goal) bands.change(i, (b) => (what === 'kind' ? ofKind(b, goal) : NUMBERS[what].set(b, NUMBERS[what].get(goal))))
    },
  }
}

const DIALS = [['freq', 'frequency'], ['gain', 'gain'], ['q', 'q']] as const

/** The same band as knobs, for a phone. Only what it has can be turned. */
function dialsOf(bands: Bands, one: EditorBand, i: number, goal: Band | undefined): EditorKnob[] {
  const band = bands.at(i)
  return DIALS.flatMap(([what, label]) => {
    const [number, { scale, show }] = [one[what], NUMBERS[what]]
    if (!number) return []
    const meek = band && goalOf(band, goal, what)
    return {
      key: what,
      label,
      modelValue: number.at,
      text: number.text,
      target: meek === undefined ? null : place(scale, meek),
      targetText: meek === undefined ? undefined : show(meek),
      'onUpdate:modelValue': (at) => bands.set(i, what, valueAt(scale, at)),
      onTake: () => one.onTake(what),
      onStep: (by) => bands.set(i, what, valueAt(scale, stepped(number.at, by, { scale, show }))),
      onType: () => one.onType?.(what),
    }
  })
}

function points(eq: readonly Band[], chosen: number): PlotPoint[] {
  return eq.map((one, i) => {
    const { freq, gain } = one
    const said = cuts(one.kind) ? shownBand(one) : `${hz(freq)}, ${db(gain)}`
    return { n: i + 1, x: across(freq, 1), y: curves.gainUp(gain), label: `band ${i + 1}, ${said}`, tip: said, isChosen: chosen === i }
  })
}

const nth = (name: string) => Number(name) - 1

/** What the numbered squares on the picture do. */
function squares(hands: Hands, bands: Bands) {
  return {
    onPick: (name: string) => (hands.rack.band.value = nth(name)),
    onGrab: (name: string) => {
      const one = bands.at(nth(name))
      if (one) hands.grab([across(one.freq, 1), curves.gainUp(one.gain)])
    },
    onMove: (name: string, dx: number, dy: number) => {
      const from = hands.held()
      if (from) bands.change(nth(name), (b) => ({ ...movedTo(b, inside('freq', freqAt(from[0] + dx, 1))), gain: inside('gain', curves.gainAt(from[1] + dy)) }))
    },
    onCancel: hands.giveBack,
    onStep: (name: string, right: number, up: number) => {
      bands.change(nth(name), (b) => ({ ...movedTo(b, inside('freq', NUMBERS.freq.step(b.freq, right))), gain: inside('gain', NUMBERS.gain.step(b.gain, up)) }))
    },
    /** A wheel up makes a bell narrower. */
    onWheel: (name: string, by: number) => {
      const one = bands.at(nth(name))
      if (one?.kind === 'bell') bands.set(nth(name), 'q', NUMBERS.q.step(bands.turned(nth(name), 'q', one), 3 * by))
    },
    onDrop: (name: string) => bands.drop(nth(name)),
    onAdd: (x: number, y: number) => {
      const freq = inside('freq', freqAt(x, 1))
      bands.add({ kind: freq > 9000 ? 'high shelf' : 'bell', freq, gain: inside('gain', curves.gainAt(y)), bw: 1 })
    },
  }
}

/** The buttons after the cards: meek's bands that nothing here stands for, then a new one of each kind. */
function adding(hands: Hands, bands: Bands, paired: readonly (Band | undefined)[]) {
  const missing = hands.rack.known('eq') ? doing(hands.rack.marks.value.eq).filter((m) => !paired.includes(m)) : []
  // The cuts start where they take little.
  const fresh = [['bell', 1000], ['low shelf', 150], ['high shelf', 8000], ['low cut', 80], ['high cut', KNOBS.freq.scale.hi]] as const
  return [
    ...missing.map((m, i) => {
      const name = `→ ${cuts(m.kind) ? m.kind : db(m.gain)} at ${hz(m.freq)}`
      // Two that are missing can read alike.
      return { key: `${i} ${name}`, name, onPick: () => bands.add(m) }
    }),
    ...fresh.map(([kind, freq]) => ({ key: kind, name: `+ ${kind}`, onPick: () => bands.add({ kind, freq, gain: 0, bw: 1 }) })),
  ]
}

export function bandsBlock(hands: Hands): () => Body {
  const { rack } = hands
  const bands = bandsOf(hands)
  const handlers = squares(hands, bands)
  const paint = computed(() => {
    const { report, tone } = rack.played.value
    const meek = rack.known('eq') ? doing(rack.marks.value.eq) : []
    return curves.tonePaint({ orig: tone.orig, yours: tone.yours, floor: report.tone.floor_hz, bands: rack.desk.value.eq, meek, fit: report.tone.fit })
  })
  return () => {
    const { eq } = rack.desk.value
    const paired = pairs(eq, rack.marks.value.eq)
    // A band that meek has none for, it would leave flat.
    const goals = rack.known('eq') ? eq.map((one, i) => paired[i] ?? flat(one)) : []
    const cards = eq.map((one, i) => card(hands, bands, { one, i, goal: goals[i] }))
    const chosen = cards[rack.band.value]
    const isLeft = Boolean(rack.played.value.report.tone.fit?.left)
    return {
      plot: {
        paint: paint.value,
        label: `Your tone and the original’s from low to high, ${isLeft ? 'what this EQ does, and what meek leaves as it is' : 'and what this EQ does'}. Double-click to add a band.`,
        ink: 'this EQ',
        dim: isLeft ? 'left as it is' : undefined,
        axis: [100, 1000, 10000].map((f) => ({ at: across(f, 1), label: f < 1000 ? `${f} Hz` : `${f / 1000} kHz`, ends: f > 5000 })),
        scale: [6, 0, -6].map((g) => ({ at: curves.gainUp(g), label: `${g > 0 ? '+' : ''}${g} dB` })),
        points: points(eq, rack.band.value),
        ...handlers,
      },
      bands: cards,
      dials: chosen ? dialsOf(bands, chosen, rack.band.value, goals[rack.band.value]) : [],
      adds: eq.length < BANDS ? adding(hands, bands, paired) : [],
    }
  }
}
