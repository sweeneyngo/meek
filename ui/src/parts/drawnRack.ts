/** A made-up rack for the parts page, so that a block's editor can be tried there with no song. */
import { type ShallowRef, ref, shallowRef } from 'vue'
import type { Played } from '../brain'
import { type Desk, withUnit } from '../desk'
import { report } from '../fixtures'
import type { Rack } from '../rack'
import { type Doing, type OpenRack, openBlock } from '../open'
import { CENTERS, response } from '../pictures'
import type { Phrase, Unit } from '../types'

const MEEK: Desk = {
  eq: [
    { kind: 'bell', freq: 420, gain: -4, bw: 1.2 },
    { kind: 'high shelf', freq: 9000, gain: 3, bw: 1 },
  ],
  comp: { threshold: -24, ratio: 3.1 },
  room: { decay: 1.6, send: -14, high_cut: 7000, low_cut: 200, width: 1 },
  delay: { ms: 350, level: -14, feedback: -8 },
  level: 2,
  riding: false,
}
const START: Desk = { ...MEEK, eq: [{ kind: 'bell', freq: 600, gain: -1, bw: 1 }, ...MEEK.eq.slice(1)], comp: { threshold: -15, ratio: 2 }, room: { ...MEEK.room, decay: 1.1, send: -22 }, delay: { ...MEEK.delay, ms: 500, level: -20 }, level: 0 }

/** A voice's tone from low to high: two broad humps. */
const TONE = CENTERS.map((_, i) => -34 - 0.12 * (i - 8) ** 2 + 6 * Math.exp(-(((i - 17) / 3) ** 2)))
/** A minute of words, each swelling and dying. */
const VOICE = Float32Array.from({ length: 6000 }, (_, i) => -20 - 26 * (1 - Math.abs(Math.sin(i / 23))) - 7 * Math.abs(Math.sin(i / 190)))

/** What the made-up voice measures with the knobs at `desk`. */
function played(desk: Desk): Played {
  const { comp, room } = desk
  const space = [['tail_early', room.send - 8, -20], ['tail_rt60', room.decay, 1.9]] as const
  const phrases: Phrase[] = Array.from({ length: 9 }, (_, i) => ({ start: 3 + 6 * i, end: 7 + 6 * i, orig: -16 + 3 * Math.sin(i * 1.9), yours: -18 + 6 * Math.sin(i * 2.3) + desk.level }))
  const heard = VOICE.map((v) => v + 4)
  return {
    report: report({}, { space: space.map(([key, yours, orig]) => ({ key, label: key, orig, yours, house: null, diff: 0, tol: 1, status: 'ok', advice: '' })), delay: { orig: { ms: 350, note: '', level: -14, feedback: -8 }, yours: null, status: 'ok', advice: '' }, phrases }),
    tone: { orig: TONE.map((v, i) => v + response(MEEK.eq, CENTERS[i] ?? 1000)), yours: TONE.map((v, i) => v + response(desk.eq, CENTERS[i] ?? 1000)) },
    gain: new Float32Array(1),
    heard,
    cut: heard.map((v) => -Math.max(0, v - comp.threshold) * (1 - 1 / comp.ratio)),
  }
}

/** An open block's rack, which takes what is turned by itself. */
export type DrawnRack = OpenRack & Pick<Rack, 'turn' | 'fix' | 'flip' | 'out'> & { marks: ShallowRef<Desk> }

/** Without a page there is no line, so what is turned goes straight into the rack. */
export function onRack(rack: DrawnRack, unit: () => Unit): Doing {
  return {
    turn: (desk) => rack.turn(desk, unit()),
    actions: () => [
      { name: 'match', isMain: true, onPick: () => void rack.fix(unit()) },
      { name: rack.out.value.has(unit()) ? 'turn on' : 'turn off', onPick: () => rack.flip(unit()) },
    ],
  }
}

export function drawnRack(): DrawnRack {
  const desk = shallowRef(START)
  const now = shallowRef(played(START))
  const out = shallowRef(new Set<Unit>())
  const turn = (next: Desk) => {
    desk.value = next
    now.value = played(next)
  }
  return {
    desk,
    marks: shallowRef(MEEK),
    played: now,
    band: ref(0),
    original: VOICE,
    out,
    known: () => true,
    turn,
    fix: async (unit) => {
      turn(withUnit(desk.value, unit, MEEK))
      return null
    },
    flip: (unit) => void (out.value = new Set(out.value.has(unit) ? [...out.value].filter((u) => u !== unit) : [...out.value, unit])),
  }
}

export function drawnBlock(unit: Unit) {
  const time = ref(9)
  const rack = drawnRack()
  return openBlock(rack, () => unit, { time: () => time.value, seek: (t) => void (time.value = t) }, onRack(rack, () => unit))
}
