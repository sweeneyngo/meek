import { afterEach, describe, expect, it, vi } from 'vitest'
import { deskFor, untouched } from './desk'
import { GOAL, harness, settle } from './fake-brain'
import { animate, between } from './glide'

afterEach(() => vi.unstubAllGlobals())

describe('turning by itself', () => {
  it('moves the way the knob does, and ends exactly where it should', () => {
    const to = deskFor(GOAL)
    const half = between(untouched(to), to, 'eq', 0.5)
    expect(half.eq[0]?.kind).toBe('high shelf')
    expect(half.eq[0]?.freq).toBeCloseTo(5000)
    expect(half.eq[0]?.gain).toBeCloseTo(2.5)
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
  async function byHand() {
    const steps = new Set<(at: number) => void>()
    const rack = await harness().rack((step) => {
      steps.add(step)
      return () => steps.delete(step)
    })
    return { rack, turning: () => steps.size, to: (at: number) => steps.forEach((step) => step(at)) }
  }

  it('leaves the knobs to you if you reach for them before it knows where they belong', async () => {
    const { rack, turning } = await byHand()
    const fixing = rack.fix('level')
    rack.turn({ ...rack.desk.value, level: -3 }, 'level')
    await fixing
    expect([turning(), rack.desk.value.level]).toEqual([0, -3])
    const again = rack.fix('level')
    rack.reset()
    await again
    expect([turning(), rack.desk.value.level]).toEqual([0, 0])
  })

  it('turns a knob once, however often you press', async () => {
    const { rack, turning, to } = await byHand()
    await Promise.all([rack.fix('level'), rack.fix('level')])
    expect(turning()).toBe(1)
    to(0.5)
    await rack.fix('level')
    expect(turning()).toBe(1)
    to(1)
    expect(rack.desk.value.level).toBe(4)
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
