/** What every block's editor does the same way: read a knob, turn it, and give back what a phone took away. */
import { KNOBS_IN, TYPED } from './blocks'
import type { Desk } from './desk'
import { KNOBS, clamp, place, scaleOf, valueAt } from './knobs'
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

/** Where the number of `word` stands in a line that has `word` at `from`. `off` and `on` stand for one. */
export function numberAt(word: string, from: number): [number, number] {
  const found = /[+-]?\d+(\.\d+)?|off|on/.exec(word)
  const start = from + (found?.index ?? 0)
  return [start, start + (found?.[0].length ?? 0)]
}

/** A knob of a block that isn't a band. */
export type Turnable = keyof typeof TYPED

type Shown = { lo: number; hi: number; show: (v: number) => string }

/** The first value from `v` on, `step` by step, that doesn't read as `now` does. A step too small to show would be lost once it is typed. */
function showing(v: number, now: number, step: number, range: Shown): number {
  const { lo, hi, show } = range
  const isLost = step !== 0 && v > lo && v < hi && show(v) === show(now)
  return isLost ? showing(clamp(v + step, lo, hi), now, step, range) : v
}

export function handsOn(rack: OpenRack, unit: () => Unit, clock: Clock, { turn, type }: Hold) {
  /** The knobs as they were when something in the picture was taken hold of, and where that stood. */
  let grabbed: { desk: Desk; at: [number, number] } | null = null

  const read = (id: Turnable) => KNOBS[id].get(rack.desk.value, rack.band.value)
  const scale = (id: Turnable) => scaleOf(id, KNOBS[id].get(rack.marks.value, rack.band.value))

  function write(id: Turnable, v: number) {
    const [{ name, show }, now, { lo, hi }] = [TYPED[id], read(id), scale(id)]
    // What meek would take can be further than the knob goes.
    const next = showing(clamp(v, lo, hi), now, (Math.sign(v - now) * (hi - lo)) / 500, { lo, hi, show })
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
      modelValue: place(scale(id), read(id)),
      text,
      target: known ? place(scale(id), mark) : null,
      targetText: known ? show(mark) : undefined,
      // The page scrolls under a thumb, so only sideways turns.
      isScrolling: true,
      'onUpdate:modelValue': (at) => write(id, valueAt(scale(id), at)),
      onTake: () => {
        if (known) write(id, mark)
      },
      ...(type ? { onType: () => type(`${name} ${text}`, numberAt(text, name.length + 1)) } : {}),
    }
  }

  return {
    rack,
    clock,
    turn,
    type,
    read,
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
  const { read, scale, write } = hands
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
      if (flag) write(flag.knob, valueAt(scale(flag.knob), place(scale(flag.knob), read(flag.knob)) + 0.02 * (right + up)))
    },
  }
}
