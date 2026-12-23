import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BYPASS } from './desk'
import { FakeBuffer, FakeContext, heard, installAudio, nodesOf } from './fake-audio'
import { bellQ, curveBuffer, lineUp, position, wire } from './graph'

beforeEach(() => void installAudio(10))
afterEach(() => vi.unstubAllGlobals())

const ramp = (length: number) => {
  const file = new FakeBuffer({ length, numberOfChannels: 1, sampleRate: 48000 })
  file.getChannelData(0).forEach((_, i, all) => (all[i] = i))
  return file
}

function wired() {
  const context = new FakeContext()
  const track = (name: string) => new FakeBuffer({ length: 480000, numberOfChannels: 2, sampleRate: 48000 }, name)
  const tracks = { original: track('original'), inst: track('inst'), vocal: track('vocal') }
  // @ts-expect-error The fakes only have the parts of the browser's sound that are used.
  return { context, graph: wire(context, tracks, { from: 2, loop: null }) }
}

describe('graph', () => {
  it('knows where in a loop the song is', () => {
    expect(position(5, null)).toBe(5)
    expect(position(12, [10, 14])).toBe(12)
    expect(position(14.5, [10, 14])).toBeCloseTo(10.5)
    expect(position(23, [10, 14])).toBeCloseTo(11)
  })

  it('moves a file to where the song starts: file time is song time plus the offset', () => {
    // @ts-expect-error A fake file.
    const late = lineUp(ramp(48000 * 3), 1, 2).getChannelData(0)
    expect([late[0], late.length]).toEqual([48000, 96000])
    // @ts-expect-error A fake file.
    const early = lineUp(ramp(48000 * 3), -0.5, 2).getChannelData(0)
    expect([early[23999], early[24000], early[24001]]).toEqual([0, 0, 1])
  })

  it('gives bells the width meek measured with', () => {
    expect(bellQ({ freq: 100, bw: 1 })).toBeCloseTo(Math.SQRT2, 3)
    expect(bellQ({ freq: 100, bw: 2 })).toBeCloseTo(2 / 3, 3)
  })

  it('joins the gain curve up between milliseconds', () => {
    const data = curveBuffer(new Float32Array([1, 0.5])).getChannelData(0)
    expect([...data]).toEqual([1, 0.9375, 0.875, 0.8125, 0.75, 0.6875, 0.625, 0.5625, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
  })

  it('puts every setting on the node it belongs to, and nothing when it is off', () => {
    const { context, graph } = wired()
    graph.mix('you', false)
    graph.set(BYPASS)
    const [echo] = nodesOf(context, 'delay')
    const into = () => context.nodes.filter((n) => echo && n.to.includes(echo)).map((n) => n.gain.value)
    const shelves = () => nodesOf(context, 'filter').filter((n) => n.gain.value !== 0)
    expect(shelves()).toEqual([])
    expect(into()).toEqual([0, 0])
    graph.set({
      ...BYPASS,
      eq: [{ kind: 'high shelf', freq: 5000, gain: 4, bw: 1 }],
      delay: { ms: 400, level: -20, feedback: -6 },
    })
    expect(shelves().map((n) => [n.type, n.frequency.value, n.gain.value])).toEqual([['highshelf', 5000, 4]])
    expect(echo?.delayTime.value).toBeCloseTo(0.4)
    expect(into().map((v) => Math.round(20 * Math.log10(v)))).toEqual([-20, -6])
    expect(heard(context)).toEqual(['inst', 'vocal'])
  })
})
