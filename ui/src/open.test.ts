import { describe, expect, it } from 'vitest'
import { drawnBlock } from './parts/drawnRack'

const knobs = (unit: Parameters<typeof drawnBlock>[0]) => drawnBlock(unit).value.knobs?.map(({ label, text }) => `${label} ${text}`)
const bands = (block: ReturnType<typeof drawnBlock>) => block.value.bands?.map(({ freq, q, gain }) => [freq.text, q?.text ?? '-', gain.text].join(', '))

describe('an open block', () => {
  it('has every knob of its unit, each with its real unit', () => {
    expect(knobs('comp')).toEqual(['threshold -15.0 dB', 'ratio 2.0:1'])
    expect(knobs('room')).toEqual(['decay 1.10 s', 'send -22.0 dB', 'high cut 7.00 kHz', 'low cut 200 Hz', 'width 100 %'])
    expect(knobs('delay')).toEqual(['time 500 ms', 'send -20.0 dB', 'feedback 40 %'])
    expect(knobs('level')).toEqual(['volume 0.0 dB'])
    expect(bands(drawnBlock('eq'))).toEqual(['600 Hz, 1.41, -1.0 dB', '9.00 kHz, -, +3.0 dB'])
  })

  it('takes where meek would put a knob', () => {
    const block = drawnBlock('comp')
    const threshold = () => block.value.knobs?.[0]
    expect(threshold()?.targetText).toBe('-24.0 dB')
    threshold()?.onTake()
    expect(threshold()?.text).toBe('-24.0 dB')
    expect(threshold()?.modelValue).toBe(threshold()?.target)
  })

  it('adds a band where the picture is double-clicked, as many as are heard, and gives back what a phone takes', () => {
    const block = drawnBlock('eq')
    for (const x of [0.2, 0.5, 0.7]) block.value.plot.onAdd?.(x, 0.7)
    expect(bands(block)).toHaveLength(4)
    expect(block.value.adds).toEqual([])

    const before = bands(block)
    block.value.plot.onGrab?.('1')
    block.value.plot.onMove?.('1', 0.2, 0.2)
    expect(bands(block)).not.toEqual(before)
    block.value.plot.onCancel?.()
    expect(bands(block)).toEqual(before)
  })
})
