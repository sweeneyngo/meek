import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIVE, untouched } from './chain'
import { type Desk, deskFor, deskOf, turned } from './desk'
import { type Change, GOAL, harness, settle } from './fake-brain'
import { type Deferred, deferred } from './fixtures'
import { animate, between } from './glide'
import type { Settings } from './types'

afterEach(() => vi.unstubAllGlobals())

describe('turning by itself', () => {
  it('moves the way the knob does, and ends exactly where it should', () => {
    const to = deskFor(GOAL)
    const low = (d: Desk) => deskOf(untouched(FIVE.map((b) => turned(b, d))))
    const half = between(low(to), to, 'eq', 0.5)
    expect(half.eq[0]?.kind).toBe('high shelf')
    expect(half.eq[0]?.freq).toBeCloseTo(5000)
    expect(half.eq[0]?.gain).toBeCloseTo(2.5)
    const cut = { ...to, eq: [{ kind: 'high cut' as const, freq: 3000, gain: 0, bw: 1 }] }
    expect(between(low(cut), cut, 'eq', 0.5).eq[0]?.freq, 'a cut comes in from the end').toBeCloseTo(7348, 0)
    const from = { ...to, delay: { ...to.delay, ms: 100 } }
    expect(between(from, to, 'delay', 0.5).delay.ms, 'halfway round a dial that doubles').toBeCloseTo(200)
    expect(between(from, to, 'delay', 1)).toEqual(to)
    expect(between(from, to, 'delay', 0.5).level).toBe(from.level)
  })

  it('jumps there at once if you asked for less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const steps: number[] = []
    animate((at) => void steps.push(at))
    expect(steps).toEqual([1])
  })

  /** A rack whose knobs turn when the test says so, and how many are turning. */
  async function byHand(change: Change = {}) {
    const steps = new Set<(at: number) => void>()
    const rack = await harness(change).rack((step) => {
      steps.add(step)
      return () => steps.delete(step)
    })
    return { rack, turning: () => steps.size, to: (at: number) => steps.forEach((step) => step(at)) }
  }

  it('leaves the knobs to you if you reach for them before it knows where they belong', async () => {
    const { rack, turning } = await byHand()
    // The open one: turning any other asks anew where the open one belongs, and that alone would stop it.
    rack.show('level')
    const fixing = rack.fix('level')
    rack.turn({ ...rack.desk.value, level: -3 }, 'level')
    await fixing
    expect([turning(), rack.desk.value.level]).toEqual([0, -3])
    const again = rack.fix('level')
    rack.go(rack.start)
    await again
    expect([turning(), rack.desk.value.level]).toEqual([0, 0])
  })

  it("doesn't start over when you press again: it goes straight to the end", async () => {
    const { rack, turning, to } = await byHand()
    await Promise.all([rack.fix('level'), rack.fix('level')])
    expect(turning()).toBe(1)
    to(0.5)
    expect(rack.desk.value.level).toBeLessThan(4)
    await rack.fix('level')
    expect([turning(), rack.desk.value.level]).toEqual([0, 4])
  })

  it('waits for the answer it asked for, however often you press', async () => {
    const answers: Deferred<Settings>[] = []
    const { rack, turning } = await byHand({ solve: () => (answers[answers.length] = deferred<Settings>()).promise })
    rack.turn({ ...rack.desk.value, level: 1 }, 'level')
    rack.turn({ ...rack.desk.value, comp: { threshold: -40, ratio: 2 } }, 'comp')
    expect(answers.length, 'the open block belongs somewhere else after another one was turned').toBe(1)
    const presses = [rack.fix('eq'), rack.fix('eq'), rack.fix('eq')]
    expect(answers.length, 'one for all three').toBe(2)
    answers[1]?.reject(new Error('no voice'))
    await Promise.all(presses)
    expect([rack.error.value, turning()]).toEqual(['no voice', 0])
    const again = rack.fix('eq')
    expect(answers.length, 'and works again after one that failed').toBe(3)
    answers[2]?.resolve(GOAL)
    await again
    expect(turning()).toBe(1)
  })

  it('finishes the unit it was setting when you open the next one', async () => {
    const { rack, turning, to } = await byHand()
    await rack.fix('eq')
    to(0.4)
    rack.show('comp')
    await settle()
    expect(turning()).toBe(0)
    expect(rack.desk.value.eq).toEqual(GOAL.eq)
    expect(rack.words.value.eq.word).toBe('Match')
  })

  it('stops as soon as you take the knob', async () => {
    const { rack, turning, to } = await byHand()
    await rack.fix('level')
    to(0.5)
    expect([turning(), Math.round(rack.desk.value.level)]).toEqual([1, 2])
    rack.turn({ ...rack.desk.value, level: -3 }, 'level')
    expect([turning(), rack.desk.value.level]).toEqual([0, -3])
  })
})
