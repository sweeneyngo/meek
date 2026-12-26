import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIVE, untouched } from './chain'
import { type Desk, deskFor, deskOf, turned } from './desk'
import { type Change, GOAL, harness, measured, played, settle } from './fake-brain'
import { type Deferred, deferred } from './fixtures'
import { animate, between } from './glide'
import type { Settings } from './types'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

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

  it('is there after 0.3 seconds, however few pictures there are', () => {
    const frames: ((t: number) => void)[] = []
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('requestAnimationFrame', (next: (t: number) => void) => frames.push(next))
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const steps: number[] = []
    animate((at) => void steps.push(at))
    for (const t of [1150, 1300]) frames.shift()?.(t)
    expect([steps, frames.length]).toEqual([[0.5, 1], 0])
  })

  /** A rack whose knobs turn when the test says so, how many are turning, and all it asked core to play. */
  async function byHand(change: Change = {}) {
    const steps = new Set<(at: number) => void>()
    const h = harness(change)
    const rack = await h.rack((step) => {
      steps.add(step)
      return () => steps.delete(step)
    })
    return { rack, asked: h.asked, turning: () => steps.size, to: (at: number) => steps.forEach((step) => step(at)) }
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

  it('asks on the way only for what is heard, and for the words where it ends, also halfway', async () => {
    /** Within 1 dB the level is right, and only the volume moves are missing, which come at the end. */
    const near = (s: Settings) => measured(Math.abs(s.level - 4) < 1 ? { ...s, level: 4 } : s)
    const { rack, asked, to } = await byHand({ measure: near })
    /** What was asked since the last time, and what the block says now. */
    let from = asked.length
    async function came() {
      await settle()
      const levels = asked.slice(from).map(({ level }) => Number(level.toFixed(1)))
      from = asked.length
      return [rack.words.value.level.word, ...levels]
    }
    const matching = rack.match('level')
    await settle()
    to(0.5)
    expect(await came()).toEqual(['Too quiet', 2])
    to(0.95)
    expect(await came()).toEqual(['Too quiet', 3.8])
    rack.stop()
    expect(await came(), 'what is heard, and the same with the others set right').toEqual(['Jumps around', 3.8, 3.8])
    expect(await matching).toBe(false)
  })

  it('says and counts nothing new until core has heard where the block stopped', async () => {
    let answer: Deferred<void> | null = null
    const play = async (s: Settings) => {
      await answer?.promise
      return played(measured(s))
    }
    const { rack, to } = await byHand({ play })
    rack.turn({ ...rack.desk.value, room: { ...rack.desk.value.room, send: -14 } }, 'room')
    await settle()
    const tail = () => rack.counted.value.space.find(({ key }) => key === 'tail_early')?.diff
    const seen = [[rack.words.value.room.word, tail()]]
    const came = async () => {
      await settle()
      seen.push([rack.words.value.room.word, tail()])
    }
    await rack.fix('room')
    to(0.99)
    await came()
    answer = deferred<void>()
    to(1)
    await came()
    answer.resolve()
    await came()
    expect(seen).toEqual([['Too dry', -3], ['Too dry', -3], ['Too dry', -3], ['Match', 0]])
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
