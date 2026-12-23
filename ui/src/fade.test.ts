import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { relay } from './fade'

type Step = { at: number; value: number; ramp: boolean }

/** A volume that follows its plan as the browser's do. */
class Plan {
  steps: Step[] = []
  constructor(readonly start: number) {}
  private add(step: Step) {
    this.steps = [...this.steps, step].toSorted((a, b) => a.at - b.at)
  }
  setValueAtTime(value: number, at: number) {
    this.add({ at, value, ramp: false })
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.add({ at, value, ramp: true })
  }
  cancelScheduledValues(from: number) {
    this.steps = this.steps.filter((s) => s.at < from)
  }
  valueAt(t: number): number {
    const i = this.steps.findIndex((s) => s.at > t)
    const [before, after] = [this.steps[(i < 0 ? this.steps.length : i) - 1], this.steps[i]]
    const value = before?.value ?? this.start
    if (!before || !after?.ramp) return value
    return value + ((after.value - value) * (t - before.at)) / (after.at - before.at)
  }
}

class Out {
  gain: Plan
  constructor(_: unknown, { gain }: { gain: number }) {
    this.gain = new Plan(gain)
    outs.push(this)
  }
}

let outs: Out[] = []
beforeEach(() => {
  outs = []
  vi.stubGlobal('GainNode', Out)
})
afterEach(() => vi.unstubAllGlobals())

/** Sends a part at each of these moments, and tells when each was ended. */
function send(moments: number[]) {
  const clock = { currentTime: 0 }
  // @ts-expect-error Only the clock is used.
  const next = relay(clock)
  const ends = moments.map(() => Infinity)
  moments.forEach((t, i) => {
    clock.currentTime = t
    next(() => (at) => (ends[i] = at))
  })
  /** How loud all parts are together, and each of them. */
  const heard = (t: number) => outs.map((o, i) => (t < (ends[i] ?? 0) ? o.gain.valueAt(t) : 0))
  return { ends, heard, sum: (t: number) => heard(t).reduce((a, b) => a + b, 0) }
}

const every = (ms: number, from: number, to: number) => Array.from({ length: Math.round(((to - from) * 1000) / ms) }, (_, i) => from + (i * ms) / 1000)

describe('relay', () => {
  it.each([100, 50, 32, 24, 16, 8, 3])('is as loud as one part when a new one comes every %i ms', (ms) => {
    const { sum } = send([0, ...every(ms, 0.2, 0.6)])
    const loudness = every(0.5, 0, 0.8).map(sum)
    expect(Math.min(...loudness)).toBeGreaterThan(0.999)
    expect(Math.max(...loudness)).toBeLessThan(1.001)
  })

  it('follows a hand on a knob closely, and ends with the newest part alone', () => {
    const moments = [0, ...every(8, 0.2, 0.6)]
    const { heard, ends } = send(moments)
    const sent = (t: number) => moments.filter((m) => m <= t).length - 1
    for (const t of every(5, 0.3, 0.6)) {
      const newest = heard(t).findLastIndex((v) => v > 0)
      expect((moments[sent(t)] ?? 0) - (moments[newest] ?? 0), `at ${t}`).toBeLessThan(0.05)
    }
    expect(heard(0.7).map((v) => Math.round(v))).toEqual(moments.map((_, i) => (i === moments.length - 1 ? 1 : 0)))
    expect(ends.filter((at) => at === Infinity).length, 'all but the newest have ended').toBe(1)
  })
})
