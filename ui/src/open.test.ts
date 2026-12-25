import { describe, expect, it } from 'vitest'
import { openBlock } from './open'
import { drawnBlock, drawnRack } from './parts/drawnRack'
import type { PlotMark } from './parts/Plot.vue'
import type { Band, Unit } from './types'

const knobs = (unit: Unit) => drawnBlock(unit).value.knobs?.map(({ label, text }) => `${label} ${text}`)
const bands = (block: ReturnType<typeof drawnBlock>) => block.value.bands?.map(({ freq, q, gain }) => [freq.text, q?.text ?? '-', gain.text].join(', '))
const rounded = (eq: readonly Band[]) => eq.map(({ kind, freq, bw, gain }) => [kind, freq.toFixed(6), bw.toFixed(6), gain])

function opened(unit: Unit) {
  const rack = drawnRack()
  return { rack, block: openBlock(rack, () => unit, { time: () => 9, seek: () => undefined }) }
}

/** Presses every target of an EQ's cards, each band's q before its frequency and its gain. */
function takeBands(block: ReturnType<typeof drawnBlock>) {
  for (const i of [0, 1, 2]) {
    for (const what of ['q', 'freq', 'gain'] as const) {
      const card = block.value.bands?.[i]
      if (card?.[what]?.target) card.onTake(what)
    }
  }
}

const placeOf = (marks: readonly PlotMark[] | undefined, label: string) => marks?.find((mark) => mark.label === label)?.at ?? Number.NaN
const reads = (block: ReturnType<typeof drawnBlock>, label: string) => block.value.knobs?.find((knob) => knob.label === label)?.text

function hold(block: ReturnType<typeof drawnBlock>, name: string, dx: number, dy: number) {
  block.value.plot.onGrab?.(name)
  block.value.plot.onMove?.(name, dx, dy)
}

/** Takes hold of a flag and leaves it at `to`, across or up whichever way it goes. */
function dropFlag(block: ReturnType<typeof drawnBlock>, name: string, to: number) {
  const { levels = [], times = [] } = block.value.plot
  const isLevel = levels.some((flag) => flag.name === name)
  const by = to - Number([...levels, ...times].find((flag) => flag.name === name)?.at)
  hold(block, name, isLevel ? 0 : by, isLevel ? by : 0)
  block.value.plot.onEnd?.()
}

/** The longest decay, and then a drag of its flag: where it stands, and whether the picture kept still. */
function longest(reverb: ReturnType<typeof drawnBlock>) {
  reverb.value.knobs?.[0]?.['onUpdate:modelValue'](1)
  const [at, axis] = [Number(reverb.value.plot.times?.[0]?.at), reverb.value.plot.axis]
  hold(reverb, 'decay', -0.6, 0)
  return { isInside: at < 0.9, isStill: JSON.stringify(reverb.value.plot.axis) === JSON.stringify(axis) }
}

describe('an open block', () => {
  it('has every knob of its unit, each with its real unit', () => {
    expect(knobs('comp')).toEqual(['threshold -15.0 dB', 'ratio 2.0:1'])
    expect(knobs('room')).toEqual(['decay 1.10 s', 'send -22.0 dB', 'high cut 7.00 kHz', 'low cut 200 Hz', 'width 100 %'])
    expect(knobs('delay')).toEqual(['time 500 ms', 'send -20.0 dB', 'feedback 40 %'])
    expect(knobs('level')).toEqual(['volume 0.0 dB'])
    expect(bands(drawnBlock('eq'))).toEqual(['600 Hz, 1.41, -1.0 dB', '9.00 kHz, -, +3.0 dB'])
  })

  it('ends up exactly where meek would, when every target is taken in turn', () => {
    for (const unit of ['comp', 'room', 'delay', 'level'] as const) {
      const { rack, block } = opened(unit)
      block.value.knobs?.forEach((_, i) => block.value.knobs?.[i]?.onTake())
      expect(rack.desk.value[unit]).toEqual(rack.marks.value[unit])
    }
    const { rack, block } = opened('eq')
    // A third band, which meek would leave flat.
    block.value.plot.onAdd?.(0.5, 0.9)
    takeBands(block)
    expect(rounded(rack.desk.value.eq.slice(0, 2))).toEqual(rounded(rack.marks.value.eq))
    expect(rack.desk.value.eq[2]?.gain).toBe(0)
  })

  it('reads on its knob what a flag or a square is dropped on, by the picture’s own numbers', () => {
    const comp = drawnBlock('comp')
    dropFlag(comp, 'threshold', placeOf(comp.value.plot.scale, '-24 dB'))
    expect(reads(comp, 'threshold')).toBe('-24.0 dB')

    const reverb = drawnBlock('room')
    dropFlag(reverb, 'send', placeOf(reverb.value.plot.scale, '-24 dB'))
    dropFlag(reverb, 'decay', placeOf(reverb.value.plot.axis, '1.5 s'))
    expect([reads(reverb, 'send'), reads(reverb, 'decay')]).toEqual(['-24.0 dB', '1.50 s'])
    expect(longest(reverb)).toEqual({ isInside: true, isStill: true })

    const delay = drawnBlock('delay')
    dropFlag(delay, 'echo', placeOf(delay.value.plot.scale, '-24 dB'))
    dropFlag(delay, 'ms', placeOf(delay.value.plot.axis, '1 s'))
    expect([reads(delay, 'send'), reads(delay, 'time')]).toEqual(['-24.0 dB', '1000 ms'])

    const level = drawnBlock('level')
    dropFlag(level, 'level', 0.75)
    expect(reads(level, 'volume')).toBe('+12.0 dB')

    const eq = drawnBlock('eq')
    const { points, axis, scale } = eq.value.plot
    hold(eq, '2', placeOf(axis, '1 kHz') - Number(points?.[1]?.x), placeOf(scale, '+6 dB') - Number(points?.[1]?.y))
    expect(bands(eq)?.[1]).toBe('1.00 kHz, -, +6.0 dB')
  })

  it('adds a band where the picture is double-clicked, as many as are heard, and gives back what a phone takes', () => {
    const block = drawnBlock('eq')
    for (const x of [0.2, 0.5, 0.7]) block.value.plot.onAdd?.(x, 0.7)
    expect(bands(block)).toHaveLength(4)
    expect(block.value.adds).toEqual([])

    const before = bands(block)
    hold(block, '1', 0.2, 0.2)
    expect(bands(block)).not.toEqual(before)
    block.value.plot.onCancel?.()
    expect(bands(block)).toEqual(before)
  })
})
