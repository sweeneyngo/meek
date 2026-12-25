import { describe, expect, it } from 'vitest'
import type { Played } from './brain'
import { BYPASS } from './desk'
import { GOAL, harness, measured, played, settle } from './fake-brain'
import { type Deferred, deferred, report, tick } from './fixtures'
import { KNOBS } from './knobs'
import type { Rack } from './rack'
import type { Settings, Unit } from './types'

const words = (r: Rack) => r.units.map((u) => r.words.value[u].word)

describe('rack', () => {
  it('starts with your vocal as it is, and says what each unit has to put right', async () => {
    const h = harness()
    const rack = await h.rack()
    expect(h.sent).toEqual([BYPASS])
    expect(words(rack)).toEqual(['Dull', 'Uneven', 'Dry', 'Missing', 'Too quiet'])
    expect(rack.open.value).toBe('eq')
    expect(rack.units.filter(rack.fits)).toEqual(['eq', 'comp', 'room', 'delay', 'level'])
  })

  it('sets one unit after the other until everything matches', async () => {
    const h = harness()
    const rack = await h.rack()
    const set: Unit[] = []
    for (let next = rack.units.find(rack.fits); next && set.length < 20; next = rack.units.find(rack.fits)) {
      set.push(next)
      await rack.fix(next)
      await settle()
    }
    expect(set).toEqual(['eq', 'comp', 'room', 'delay', 'level'])
    expect(words(rack)).toEqual(['Match', 'Match', 'Match', 'Match', 'Match'])
    expect(h.sent.at(-1)).toEqual(GOAL)
  })

  it('cuts off what the original has none of, and never calls it a match or close without that', async () => {
    const band = (kind: Settings['eq'][0]['kind'], freq: number, gain = 0) => ({ kind, freq, gain, bw: 1 })
    const eq = [band('high cut', 3170), band('low cut', 600)]
    const missing = (bands: Settings['eq']) => report({}, { tone: { ...report().tone, fit: { top_hz: 16000, before: 9, after: 2, bands, by_band: [[200, -5]] } } })
    const shelf = band('high shelf', 5000, -9)
    const left = ([first]: Settings['eq']) => (first && [1300, 3200, 8000].includes(first.freq) ? [shelf] : null)
    const h = harness({ goal: { ...BYPASS, eq }, measure: (s) => missing(left(s.eq) ?? (s.eq.some(({ kind }) => kind === 'high cut') ? [] : eq)) })
    const rack = await h.rack()
    expect([h.sent, words(rack)[0]]).toEqual([[BYPASS], 'Harsh'])
    await rack.fix('eq')
    await settle()
    expect([h.sent.at(-1)?.eq, words(rack)[0]]).toEqual([eq, 'Match'])
    const said = []
    for (const low of [[], [band('low cut', 80)], [band('bell', 300, -8)], [band('low shelf', 700, -12)]]) {
      rack.turn({ ...rack.desk.value, eq: [band('high cut', 3170), ...low] }, 'eq')
      await settle()
      said.push([words(rack)[0], rack.fits('eq')])
    }
    expect(said, 'core has nothing to say about the lows once the high cut is there').toEqual([['Muddy', true], ['Muddy', true], ['Muddy', true], ['Match', false]])
    const highs = []
    for (const bands of [[band('low cut', 1300)], ...[3180, 3200, 8000].map((freq) => [band('high cut', freq), band('low cut', 600)])]) {
      rack.turn({ ...rack.desk.value, eq: bands }, 'eq')
      await settle()
      highs.push(words(rack)[0])
    }
    expect(highs, 'without a high cut, or with one over meek’s, too much is left, though the lows are furthest off. If core has nothing to ask for, it is close enough').toEqual(['Harsh', 'Match', 'Harsh', 'Harsh'])
    const never = await harness({ goal: { ...BYPASS, eq }, measure: () => missing(eq) }).rack()
    await never.fix('eq')
    await settle()
    expect([words(never)[0], never.fits('eq')]).toEqual(['Harsh', false])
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
        if (slow.asked.length <= 8) return Promise.resolve(played(measured(s)))
        const answer = deferred<Played>()
        waiting.push(answer)
        return answer.promise
      },
    })
    const other = await slow.rack()
    expect(slow.asked.length, 'opening asks for the goal, the bare vocal, its tone alone and each unit off').toBe(h.asked.length)
    for (const db of [1, 2, 3]) other.turn(KNOBS.level.set(rack.desk.value, db, 0), 'level')
    expect(slow.sent.slice(1).map((s) => s.level), 'every turn is heard').toEqual([1, 2, 3])
    waiting.shift()?.resolve(played(measured({ ...BYPASS, level: 1 })))
    await tick()
    waiting.shift()?.resolve(played(measured({ ...GOAL, level: 1 })))
    await tick()
    expect(slow.asked.slice(8).map((s) => s.level)).toEqual([1, 1, 3])
  })

  it('changes no volume move until you ask for it', async () => {
    const solve = async (s: Settings, unit: Unit): Promise<Settings> => (unit === 'level' ? { ...s, level: 4, moves: [[20, 24, -3]] } : { ...s, [unit]: GOAL[unit] })
    const h = harness({ solve })
    const rack = await h.rack()
    rack.show('level')
    for (const unit of ['eq', 'comp', 'room', 'delay', 'level'] as const) await rack.fix(unit)
    await settle()
    expect(rack.moves.value).toEqual(GOAL.moves)
    rack.turn(KNOBS.gain.set(rack.desk.value, 1, 0), 'eq')
    rack.show('level')
    await settle()
    expect([rack.moves.value, h.sent.at(-1)?.moves]).toEqual([GOAL.moves, GOAL.moves])
    await rack.fix('level')
    await settle()
    expect([rack.moves.value, h.sent.at(-1)?.moves]).toEqual([[[20, 24, -3]], [[20, 24, -3]]])
    rack.show('eq')
    rack.go(rack.start)
    await settle()
    expect(rack.now().moves, 'back at the start, they are those that fit there').toEqual(GOAL.moves)
  })

  it('keeps you on the EQ band you chose, or on one that is there', async () => {
    const two = { ...GOAL, eq: [...GOAL.eq, { kind: 'bell' as const, freq: 300, gain: -4, bw: 1 }] }
    const rack = await harness({ goal: two, solve: async (s) => ({ ...s, eq: GOAL.eq }) }).rack()
    rack.band.value = 1
    rack.turn(KNOBS.ratio.set({ ...rack.desk.value, comp: { threshold: -30, ratio: 2 } }, 6, 0), 'comp')
    await rack.fix('eq')
    expect([rack.desk.value.eq.length, rack.band.value]).toEqual([1, 0])
    const cut = { kind: 'low cut' as const, freq: 80, gain: 0, bw: 1 }
    const chosen = [[...GOAL.eq, cut], [cut], [...GOAL.eq, cut], [...GOAL.eq, { ...cut, freq: 90 }]].map((eq) => {
      rack.turn({ ...rack.desk.value, eq }, 'eq')
      return rack.band.value
    })
    expect(chosen, 'one that comes is chosen, stays so when the one ahead of it goes, and so is that one when it is back. One that is typed anew is chosen too').toEqual([1, 0, 0, 1])
    const before = rack.now()
    rack.turn({ ...rack.desk.value, eq: [...GOAL.eq, cut] }, 'eq')
    rack.band.value = 0
    rack.go(before)
    expect(rack.band.value, 'an undo leaves the one you pressed in hand').toBe(0)
  })

  it('takes a unit out and puts it back where it was', async () => {
    const h = harness()
    const rack = await h.rack()
    await rack.fix('eq')
    rack.flip('eq')
    await settle()
    expect(h.sent.at(-1)?.eq).toEqual([])
    expect(rack.fits('eq'), 'a match leaves it out').toBe(false)
    rack.flip('eq')
    await settle()
    expect(h.sent.at(-1)?.eq).toEqual(GOAL.eq)
    expect(rack.words.value.eq.word).toBe('Match')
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
    expect(rack.known('room'), 'so its marks stay').toBe(true)
    expect(rack.fits('room')).toBe(false)
    rack.turn({ ...rack.desk.value, level: 2 }, 'level')
    await settle()
    expect(rack.words.value.room.word, 'the level does not change what a reverb can do').toBe('Close')
    rack.turn(KNOBS.send.set(rack.desk.value, -30, 0), 'room')
    await settle()
    expect(rack.words.value.room.word, 'turned away by hand, it can be set again').not.toBe('Close')
  })

  it('has no marks for what only your ears can judge', async () => {
    const hidden = (s: Settings) => ({ ...measured(s), delay: { orig: null, yours: null, status: 'unknown' as const, advice: '' } })
    const rack = await harness({ measure: hidden }).rack()
    expect([rack.words.value.delay.word, rack.known('delay'), rack.known('eq')]).toEqual(['By ear', false, true])
    expect(rack.units, 'and says so').toContain('delay')
  })

  const far = (s: Settings) => {
    const r = measured(s)
    return { ...r, space: r.space.map((x) => (x.key === 'tail_early' ? { ...x, diff: s.room ? 9 : -70, yours: s.room ? 9 : -70, status: 'fix' as const } : x)) }
  }

  it("doesn't call a unit close that is still far off, nor offer the same thing again", async () => {
    const rack = await harness({ measure: far }).rack()
    for (const unit of ['eq', 'comp', 'room', 'delay', 'level'] as const) {
      rack.show(unit)
      await rack.fix(unit)
      await settle()
    }
    expect(words(rack)).toEqual(['Match', 'Match', 'Too wet', 'Match', 'Match'])
    expect(rack.stuck('room'), 'the reverb is the one set here, not the render').toBe(false)
    expect(rack.units.filter(rack.fits)).toEqual([])
  })

  it('never blames your render for what the other units do to it', async () => {
    const goal = { ...GOAL, comp: null }
    const smeared = (s: Settings) => report({ ...(s.delay ? { micro: -4 } : { micro: 3 }), level: s.level - 4 })
    const rack = await harness({ goal, measure: smeared }).rack()
    expect(rack.words.value.comp.word).toBe('Squashed')
    expect(rack.stuck('comp')).toBe(false)
  })

  it('calls a dry voice dry, even if the echoes fill its rests', async () => {
    const mono = (s: Settings) => report({ tail_early: s.delay || s.room ? 0 : -70, width: s.room ? 0 : -70, level: s.level - 4 })
    const rack = await harness({ measure: mono }).rack()
    expect(rack.words.value.room.word).toBe('Dry')
    await rack.fix('room')
    await settle()
    expect(rack.words.value.room.word).toBe('Match')
  })

  it('leaves out what is right without it, and lets the level make up for that', async () => {
    const even = (s: Settings) => report({ micro: 0, tail_early: s.room ? 0 : -70, level: s.level - (s.comp ? 4 : 2) })
    const h = harness({ measure: even, solve: async (s) => ({ ...s, level: 2, moves: [] }) })
    const rack = await h.rack()
    expect(rack.words.value.comp.word).toBe('Match')
    expect(rack.marks.value.comp.threshold, 'nothing to set').toBe(0)
    expect(rack.marks.value.level).toBe(2)
  })

  it('runs out of things to do, even if every unit upsets the one before', async () => {
    const contrary = (s: Settings) => report({ micro: s.eq.length > 0 ? -4 : 4, level: s.level - 4 }, { tone: { ...report().tone, fit: { top_hz: 16000, before: 5, after: 5, bands: GOAL.eq, by_band: [[8000, -5]] } } })
    let n = 0
    const solve = async (s: Settings, unit: Unit) => {
      n += 1
      if (unit === 'eq') return { ...s, eq: [{ kind: 'bell' as const, freq: 1000, gain: 3 + n / 10, bw: 1 }] }
      return unit === 'comp' ? { ...s, comp: { threshold: -20 - n / 10, ratio: 3 } } : { ...s, level: 4, moves: [] }
    }
    const rack = await harness({ measure: contrary, solve }).rack()
    rack.turn(KNOBS.send.set(rack.desk.value, -8, 0), 'room')
    await settle()
    let turns = 0
    for (let next = rack.units.find(rack.fits); next && turns < 100; next = rack.units.find(rack.fits)) {
      await rack.fix(next)
      await settle()
      turns += 1
    }
    expect(turns).toBeLessThan(20)
    expect(rack.units.some((u) => rack.words.value[u].status === 'fix'), 'and says that it is not all right').toBe(true)
    rack.turn(KNOBS.ratio.set(rack.desk.value, 8, 0), 'comp')
    await settle()
    expect(rack.units.some(rack.fits), 'your hand on a knob starts it over').toBe(true)
  })

  it('sets what the whole song needs, then leaves the part that is still off to you', async () => {
    const odd = [{ part: 'Verse', key: 'tone', label: '', diff: -12, advice: '', fit: { top_hz: 16000, before: 9, after: 2, bands: [], by_band: [[8000, 9]] satisfies [number, number][] } }]
    const rack = await harness({ measure: (s) => ({ ...measured(s), odd }) }).rack()
    expect(words(rack)[0], 'the EQ has something to do first').toBe('Dull')
    await rack.fix('eq')
    await settle()
    expect([words(rack)[0], rack.stuck('eq'), rack.fits('eq')], 'setting it again would change nothing').toEqual(['Not in the Verse', true, false])
  })

  it('leaves what your render has too much of to you', async () => {
    const goal = { ...BYPASS, level: 4 }
    const wet = (s: Settings) => report({ tail_early: 8, level: s.level - 4 })
    const rack = await harness({ goal, measure: wet }).rack()
    expect(rack.units).toEqual(['eq', 'comp', 'room', 'level'])
    expect(rack.open.value).toBe('level')
    await rack.fix('level')
    await settle()
    expect([rack.stuck('room'), rack.units.filter(rack.fits)]).toEqual([true, []])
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
