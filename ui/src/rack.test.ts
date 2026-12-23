import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Played } from './brain'
import { BYPASS, deskFor, untouched } from './desk'
import { type Change, GOAL, fakeBrain, measured, played } from './fake-brain'
import { type Deferred, deferred, report, tick } from './fixtures'
import { KNOBS } from './knobs'
import { type Glide, type Sink, animate, between, openRack } from './rack'
import type { Settings } from './types'

const at1: Glide = (step) => {
  step(1)
  return () => {}
}

function harness(change: Change = {}) {
  const sent: Settings[] = []
  const rooms: number[] = []
  const { brain, asked } = fakeBrain(change)
  const sink: Sink = { set: (s) => sent.push(s), curve: () => {}, room: () => rooms.push(sent.at(-1)?.room?.decay ?? 0) }
  return { asked, sent, rooms, rack: (glide: Glide = at1) => openRack(brain, sink, new ArrayBuffer(0), glide) }
}

type Rack = Awaited<ReturnType<ReturnType<typeof harness>['rack']>>
const words = (r: Rack) => r.units.map((u) => r.words.value[u].word)
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}

afterEach(() => vi.unstubAllGlobals())

describe('rack', () => {
  it('starts with your vocal as it is, and says what each unit has to put right', async () => {
    const h = harness()
    const rack = await h.rack()
    expect(h.sent).toEqual([BYPASS])
    expect(words(rack)).toEqual(['Dull', 'Uneven', 'Dry', 'Missing', 'Too quiet'])
    expect(rack.open.value).toBe('eq')
    expect(rack.action.value).toEqual({ kind: 'fix', unit: 'eq' })
    expect(rack.matched.value).toBe(false)
  })

  it('sets one unit after the other until everything matches', async () => {
    const h = harness()
    const rack = await h.rack()
    const steps: string[] = []
    while (rack.action.value.kind !== 'done' && steps.length < 20) {
      const { kind, unit } = rack.action.value
      steps.push(`${kind} ${unit}`)
      if (kind === 'fix') await rack.fix(unit)
      else rack.show(unit)
      await settle()
    }
    expect(steps).toEqual(['fix eq', 'next comp', 'fix comp', 'next room', 'fix room', 'next delay', 'fix delay', 'next level', 'fix level'])
    expect(words(rack)).toEqual(['Match', 'Match', 'Match', 'Match', 'Match'])
    expect(rack.matched.value).toBe(true)
    expect(h.sent.at(-1)).toEqual(GOAL)
  })

  it('judges the level by what you hear, not by what the others will do to it', async () => {
    const quieter = (s: Settings) => report({ micro: s.comp ? 0 : 3, level: s.comp ? s.level - 4 : s.level })
    const rack = await harness({ measure: quieter }).rack()
    expect(rack.words.value.level.word).toBe('Match')
    rack.turn(KNOBS.gain.set(rack.desk.value, 1, 0), 'eq')
    await settle()
    expect(rack.words.value.level.word).toBe('Match')
    await rack.fix('comp')
    await settle()
    expect(rack.words.value.level.word).toBe('Too quiet')
    await rack.fix('level')
    await settle()
    expect(rack.words.value.level.word).toBe('Match')
  })

  it('measures only the latest of several quick turns', async () => {
    const waiting: Deferred<Played>[] = []
    const h = harness()
    const rack = await h.rack()
    const slow = harness({
      play: (s) => {
        slow.asked.push(s)
        if (slow.asked.length <= 7) return Promise.resolve(played(measured(s)))
        const answer = deferred<Played>()
        waiting.push(answer)
        return answer.promise
      },
    })
    const other = await slow.rack()
    expect(slow.asked.length, 'opening asks for the goal, each unit off and the bare vocal').toBe(h.asked.length)
    for (const db of [1, 2, 3]) other.turn(KNOBS.level.set(rack.desk.value, db, 0), 'level')
    expect(slow.sent.slice(1).map((s) => s.level), 'every turn is heard').toEqual([1, 2, 3])
    waiting.shift()?.resolve(played(measured({ ...BYPASS, level: 1 })))
    await tick()
    waiting.shift()?.resolve(played(measured({ ...GOAL, level: 1 })))
    await tick()
    expect(slow.asked.slice(7).map((s) => s.level)).toEqual([1, 1, 3])
  })

  it('stops turning a knob by itself as soon as you take it', async () => {
    let step: (at: number) => void = () => {}
    let stopped = false
    const rack = await harness().rack((s) => {
      step = s
      return () => (stopped = true)
    })
    await rack.fix('level')
    step(0.5)
    expect(rack.desk.value.level).toBeCloseTo(2)
    rack.turn({ ...rack.desk.value, level: -3 }, 'level')
    expect(stopped).toBe(true)
    expect(rack.desk.value.level).toBe(-3)
  })

  it('takes a unit out and puts it back where it was', async () => {
    const h = harness()
    const rack = await h.rack()
    await rack.fix('eq')
    rack.flip('eq')
    await settle()
    expect(h.sent.at(-1)?.eq).toEqual([])
    expect(rack.action.value).toEqual({ kind: 'in', unit: 'eq' })
    rack.flip('eq')
    await settle()
    expect(h.sent.at(-1)?.eq).toEqual(GOAL.eq)
    expect(rack.words.value.eq.word).toBe('Match')
  })

  it('goes back to the start', async () => {
    const h = harness()
    const rack = await h.rack()
    const before = words(rack)
    await rack.fix('eq')
    rack.show('level')
    await rack.fix('level')
    rack.flip('comp')
    await settle()
    rack.reset()
    await settle()
    expect(h.sent.at(-1)).toEqual(BYPASS)
    expect(words(rack)).toEqual(before)
    expect(rack.out.value.size).toBe(0)
    expect(rack.action.value).toEqual({ kind: 'fix', unit: 'eq' })
  })

  it('calls a unit close once it is set as well as it can be, instead of offering the same thing again', async () => {
    const never = (s: Settings) => {
      const r = measured(s)
      return { ...r, space: r.space.map((x) => (x.key === 'tail_early' ? { ...x, diff: s.room ? 5 : -70, status: 'fix' as const } : x)) }
    }
    const rack = await harness({ measure: never }).rack()
    rack.show('room')
    expect(rack.words.value.room.word).toBe('Dry')
    await rack.fix('room')
    await settle()
    expect(rack.words.value.room.word).toBe('Close')
    expect(rack.action.value).toEqual({ kind: 'next', unit: 'delay' })
    rack.turn({ ...rack.desk.value, level: 2 }, 'level')
    await settle()
    expect(rack.words.value.room.word, 'the level does not change what a reverb can do').toBe('Close')
    rack.turn(KNOBS.send.set(rack.desk.value, -30, 0), 'room')
    await settle()
    expect(rack.words.value.room.word, 'turned away by hand, it can be set again').not.toBe('Close')
  })

  it('shows a unit that nothing here can fix once, then asks for a new render', async () => {
    const goal = { ...BYPASS, level: 4 }
    const wet = (s: Settings) => report({ tail_early: 8, level: s.level - 4 })
    const rack = await harness({ goal, measure: wet }).rack()
    expect(rack.units).toEqual(['eq', 'comp', 'room', 'level'])
    expect(rack.open.value).toBe('level')
    await rack.fix('level')
    await settle()
    expect(rack.stuck('room')).toBe(true)
    expect(rack.matched.value).toBe(false)
    expect(rack.action.value).toEqual({ kind: 'next', unit: 'room' })
    rack.show('room')
    expect(rack.action.value).toEqual({ kind: 'render', unit: 'room' })
  })

  it('points at the unit you opened last, even if an older answer comes in later', async () => {
    const answers: Record<string, Deferred<Settings>> = {}
    const rack = await harness({ solve: (_, unit) => (answers[unit] = deferred<Settings>()).promise }).rack()
    rack.turn({ ...rack.desk.value, eq: [{ kind: 'bell', freq: 300, gain: -6, bw: 1 }] }, 'eq')
    await settle()
    rack.show('comp')
    rack.show('room')
    answers.room?.resolve({ ...GOAL, room: { ...rack.marks.value.room, send: -20 } })
    await tick()
    answers.comp?.resolve({ ...GOAL, comp: { threshold: -50, ratio: 8 } })
    await tick()
    expect(rack.marks.value.room.send).toBe(-20)
    expect(rack.marks.value.comp.threshold).toBe(-24)
  })

  it('makes a new room only when its sound changes, not with every turn of the send', async () => {
    const h = harness()
    const rack = await h.rack()
    await rack.fix('room')
    await settle()
    rack.turn(KNOBS.send.set(rack.desk.value, -8, 0), 'room')
    await settle()
    expect(h.rooms).toEqual([1.4])
    rack.turn(KNOBS.decay.set(rack.desk.value, 3, 0), 'room')
    await settle()
    expect(h.rooms).toEqual([1.4, 3])
  })

  it('says what went wrong when the measuring fails, until it works again', async () => {
    const quiet = (s: Settings) => {
      if (s.level === -24) throw new Error('no sung phrases')
      return measured(s)
    }
    const rack = await harness({ measure: quiet }).rack()
    rack.turn({ ...rack.desk.value, level: -24 }, 'level')
    await settle()
    expect(rack.error.value).toBe('no sung phrases')
    rack.turn({ ...rack.desk.value, level: 1 }, 'level')
    await settle()
    expect(rack.error.value).toBe(null)
  })
})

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
})
