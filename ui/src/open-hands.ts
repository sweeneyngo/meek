/** What every block's editor does the same way: read a knob, turn it, and give back what a phone took away. */
import type { Desk } from './desk'
import { SILENT } from './desk'
import { KNOBS, type KnobId, KNOBS_OF, percent, place, scaleOf, valueAt } from './knobs'
import type { EditorKnob, EditorProps } from './parts/Editor.vue'
import type { PlotFlag } from './parts/Plot.vue'
import type { Rack } from './rack'
import type { Unit } from './types'

export type OpenRack = Pick<Rack, 'desk' | 'marks' | 'played' | 'band' | 'known' | 'turn' | 'original' | 'fix' | 'flip' | 'out'>
/** Where the song is, in seconds, and how to go elsewhere. */
export type Clock = { time: () => number; seek: (t: number) => void }
/** An editor without what it says about its block. */
export type Body = Omit<EditorProps, 'info'>

export const gained = (v: number) => `${v > 0.05 ? '+' : ''}${(Math.abs(v) < 0.05 ? 0 : v).toFixed(1)} dB`
const sent = (v: number) => (v <= SILENT + 0.2 ? 'off' : gained(v))
export const hertz = (f: number) => (Math.round(f) < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(2)} kHz`)

/** What each knob is called and how its value reads, in the words of the new look. */
const WORDS: Record<KnobId, [string, (v: number) => string]> = {
  freq: ['frequency', hertz],
  gain: ['gain', gained],
  threshold: ['threshold', gained],
  ratio: ['ratio', (v) => `${v.toFixed(1)}:1`],
  decay: ['decay', (v) => `${v.toFixed(2)} s`],
  send: ['send', sent],
  high_cut: ['high cut', hertz],
  low_cut: ['low cut', hertz],
  width: ['width', (v) => `${Math.round(100 * v)} %`],
  ms: ['time', (v) => `${Math.round(v)} ms`],
  echo: ['send', sent],
  feedback: ['feedback', (v) => `${percent(v)} %`],
  level: ['volume', gained],
}

export function handsOn(rack: OpenRack, unit: () => Unit, clock: Clock) {
  /** The knobs as they were when something in the picture was taken hold of, and where that stood. */
  let grabbed: { desk: Desk; at: [number, number] } | null = null

  const turn = (desk: Desk) => rack.turn(desk, unit())
  const read = (id: KnobId) => KNOBS[id].get(rack.desk.value, rack.band.value)
  const scale = (id: KnobId) => scaleOf(id, KNOBS[id].get(rack.marks.value, rack.band.value))
  const write = (id: KnobId, v: number) => turn(KNOBS[id].set(rack.desk.value, v, rack.band.value))

  function knob(id: KnobId): EditorKnob {
    const [label, show] = WORDS[id]
    const mark = KNOBS[id].get(rack.marks.value, rack.band.value)
    const known = rack.known(unit())
    return {
      key: id,
      label,
      modelValue: place(scale(id), read(id)),
      text: show(read(id)),
      target: known ? place(scale(id), mark) : null,
      targetText: known ? show(mark) : undefined,
      'onUpdate:modelValue': (at) => write(id, valueAt(scale(id), at)),
      onTake: () => {
        if (known) write(id, mark)
      },
    }
  }

  return {
    rack,
    clock,
    turn,
    read,
    scale,
    write,
    knobs: () => KNOBS_OF[unit()].map(knob),
    /** Keeps what is there before a drag, so that it can be given back. */
    grab: (at: [number, number]) => (grabbed = { desk: rack.desk.value, at }),
    held: () => grabbed?.at ?? null,
    giveBack: () => {
      if (grabbed) turn(grabbed.desk)
    },
  }
}

export type Hands = ReturnType<typeof handsOn>

/** Something of a picture that is dragged one way to turn a knob. `at` says where it stands for a value. */
export type Flag = { knob: KnobId; way: 'up' | 'across'; at: (v: number) => number; value: (at: number) => number }

/** A picture's flags, and what dragging one or the arrows on it do. */
export function flagged(hands: Hands, flags: Flag[]) {
  const { read, scale, write } = hands
  const show = ({ knob: id, at }: Flag): PlotFlag => ({ name: id, label: WORDS[id][0], text: WORDS[id][1](read(id)), at: at(read(id)) })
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
