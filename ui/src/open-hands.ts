/** What every block's editor does the same way: read a knob, turn it, and give back what a phone took away. */
import { reactive } from 'vue'
import { KNOBS_IN, TYPED } from './blocks'
import type { Desk } from './desk'
import { KNOBS, type Scale, clamp, place, scaleOf, valueAt } from './knobs'
import type { EditorKnob, EditorProps } from './parts/Editor.vue'
import type { PlotFlag } from './parts/Plot.vue'
import type { Rack } from './rack'
import type { Unit } from './types'

export type OpenRack = Pick<Rack, 'desk' | 'marks' | 'played' | 'band' | 'known' | 'original'>
/** Where the song is, in seconds, and how to go elsewhere. */
export type Clock = { time: () => number; seek: (t: number) => void }
/** An editor without what it says about its block. */
export type Body = Omit<EditorProps, 'info'>

export type Hold = {
  /** Something was turned, which leaves the knobs at `desk`. `typed` says the same after the block's name, and is nothing where a turn is given back. */
  turn: (desk: Desk, typed: string | null) => void
  /** Opens the line on this, with the number from `from` to `to` picked out. Without it, nothing is typed. */
  type?: (typed: string, number: readonly [from: number, to: number]) => void
}

/**
 * Where the number of `word` stands in a line that has `word` at `from`. `off` and `on` stand for one. Hz and kHz go
 * with it, or `800` or `8k` typed over `5.00 kHz` would be read as that many kHz.
 */
export function numberAt(word: string, from: number): [number, number] {
  const found = /[+-]?\d+(\.\d+)?( k?Hz)?|off|on/.exec(word)
  const start = from + (found?.index ?? 0)
  return [start, start + (found?.[0].length ?? 0)]
}

/** One step from `at`, for a press on - or +: a hundredth of the range, or as many as it takes until the number reads differently. */
export function stepped(at: number, by: 1 | -1, { scale, show }: { scale: Scale; show: (v: number) => string }): number {
  const reads = (to: number) => show(valueAt(scale, to))
  let next = at
  do next = clamp(next + by / 100, 0, 1)
  while (reads(next) === reads(at) && next > 0 && next < 1)
  return next
}

/** A knob of a block that isn't a band. */
export type Turnable = keyof typeof TYPED

/**
 * A hand turns more finely than a number reads, and what is typed is what reads. So what was turned to is kept for as
 * long as it reads the same as the desk. Without it, small turns of a wheel or an arrow would add up to nothing.
 */
function createKept() {
  const kept = reactive(new Map<string, number>())
  return {
    keep: (key: string, v: number) => void kept.set(key, v),
    of(key: string, desk: number, show: (v: number) => string): number {
      const v = kept.get(key)
      return v !== undefined && show(v) === show(desk) ? v : desk
    },
  }
}

export function handsOn(rack: OpenRack, unit: () => Unit, clock: Clock, { turn, type }: Hold) {
  /** The knobs as they were when something in the picture was taken hold of, and where that stood. */
  let grabbed: { desk: Desk; at: [number, number] } | null = null

  const kept = createKept()

  const read = (id: Turnable) => KNOBS[id].get(rack.desk.value, rack.band.value)
  /** Where the hand has it. */
  const held = (id: Turnable) => kept.of(id, read(id), TYPED[id].show)
  const scale = (id: Turnable) => scaleOf(id, KNOBS[id].get(rack.marks.value, rack.band.value))

  function write(id: Turnable, v: number) {
    const [{ name, show }, { lo, hi }] = [TYPED[id], scale(id)]
    // What meek would take can be further than the knob goes.
    const next = clamp(v, lo, hi)
    kept.keep(id, next)
    turn(KNOBS[id].set(rack.desk.value, next, rack.band.value), `${name} ${show(next)}`)
  }

  function knob(id: Turnable): EditorKnob {
    const { name, show } = TYPED[id]
    const mark = KNOBS[id].get(rack.marks.value, rack.band.value)
    const known = rack.known(unit())
    const text = show(read(id))
    return {
      key: id,
      label: name,
      modelValue: place(scale(id), held(id)),
      text,
      target: known ? place(scale(id), mark) : null,
      targetText: known ? show(mark) : undefined,
      // The page scrolls under a thumb, so only sideways turns.
      isScrolling: true,
      'onUpdate:modelValue': (at) => write(id, valueAt(scale(id), at)),
      onTake: () => {
        if (known) write(id, mark)
      },
      onStep: (by) => write(id, valueAt(scale(id), stepped(place(scale(id), held(id)), by, { scale: scale(id), show }))),
      ...(type ? { onType: () => type(`${name} ${text}`, numberAt(text, name.length + 1)) } : {}),
    }
  }

  return {
    rack,
    clock,
    turn,
    type,
    kept,
    read,
    turned: held,
    scale,
    write,
    knobs: () => {
      const one = unit()
      return one === 'eq' ? [] : KNOBS_IN[one].map(knob)
    },
    /** Keeps what is there before a drag, so that it can be given back. */
    grab: (at: [number, number]) => (grabbed = { desk: rack.desk.value, at }),
    held: () => grabbed?.at ?? null,
    giveBack: () => {
      if (grabbed) turn(grabbed.desk, null)
    },
  }
}

export type Hands = ReturnType<typeof handsOn>

/** Something of a picture that is dragged one way to turn a knob. `at` says where it stands for a value. */
export type Flag = { knob: Turnable; way: 'up' | 'across'; at: (v: number) => number; value: (at: number) => number }

/** A picture's flags, and what dragging one or the arrows on it do. */
export function flagged(hands: Hands, flags: Flag[]) {
  const { read, turned, scale, write } = hands
  const show = ({ knob: id, at }: Flag): PlotFlag => ({ name: id, label: TYPED[id].name, text: TYPED[id].show(read(id)), at: at(read(id)) })
  const find = (name: string) => flags.find((flag) => flag.knob === name)
  return {
    levels: flags.filter(({ way }) => way === 'up').map(show),
    times: flags.filter(({ way }) => way === 'across').map(show),
    onGrab: (name: string) => {
      const flag = find(name)
      if (flag) hands.grab([flag.at(read(flag.knob)), 0])
    },
    onMove: (name: string, dx: number, dy: number) => {
      const [flag, from] = [find(name), hands.held()?.[0]]
      if (!flag || from === undefined) return
      // A picture may reach past a knob's ends.
      write(flag.knob, valueAt(scale(flag.knob), place(scale(flag.knob), flag.value(from + (flag.way === 'up' ? dy : dx)))))
    },
    onCancel: hands.giveBack,
    onStep: (name: string, right: number, up: number) => {
      const flag = find(name)
      if (flag) write(flag.knob, valueAt(scale(flag.knob), place(scale(flag.knob), turned(flag.knob)) + 0.02 * (right + up)))
    },
  }
}
