import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Desk } from './desk'
import { installAudio } from './fake-audio'
import { GOAL, harness, measured, settle } from './fake-brain'
import { page } from './fake-page'
import { KNOBS } from './knobs'
import { isSame } from './rack'
import type { Unit } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

it('knows what your hand turned last: a match gives that back, and undo makes it yours again', async () => {
  /** Knobs that turn by themselves get halfway, until they are told to get there. */
  let reaches = 0.5
  const rack = await harness().rack((step) => {
    step(reaches)
    return () => undefined
  })
  const undo = createUndo({ now: rack.now, go: rack.go, isSame })
  const yours = () => [...rack.now().yours]
  const hand = (unit: Unit, change: (d: Desk) => Desk) => {
    undo.begin()
    rack.turn(change(rack.desk.value), unit)
    return yours()
  }
  rack.flip('comp')
  rack.flip('comp')
  expect(yours(), 'a switch turns no knob').toEqual([])
  expect(hand('eq', (d) => KNOBS.gain.set(d, -3, 0))).toEqual(['eq'])
  expect(hand('level', (d) => KNOBS.level.set(d, -3, 0)), 'the level only').toEqual(['eq', 'level'])
  undo.begin()
  void rack.match('eq')
  await settle()
  rack.stop()
  expect([rack.desk.value.eq[0]?.gain, yours()], 'also when it is stopped halfway').toEqual([1, ['level']])
  undo.undo()
  expect(yours()).toEqual(['eq', 'level'])
  reaches = 1
  undo.begin()
  await rack.match()
  expect(yours()).toEqual([])
  expect(hand('level', (d) => ({ ...d, riding: false })), 'the volume moves only').toEqual(['moves'])
  expect(hand('level', (d) => ({ ...d, riding: true })), 'on again, meek finds them').toEqual([])
  for (let i = 0; i < 3; i++) undo.undo()
  expect(yours()).toEqual(['eq', 'level'])
  undo.redo()
  expect(yours()).toEqual([])
  hand('level', (d) => ({ ...d, riding: false }))
  await rack.match()
  expect(yours(), 'a match has the volume moves on again').toEqual([])
  reaches = 0.5
  hand('eq', (d) => KNOBS.gain.set(d, -3, 0))
  void rack.match('eq')
  await settle()
  rack.turn(rack.desk.value, 'eq')
  expect([rack.matching.value, yours()], 'a hand that ends a match and turns nothing').toEqual([null, []])
  reaches = 1
  hand('comp', (d) => KNOBS.threshold.set(d, -50, 0))
  await rack.match()
  expect(yours(), 'a match has nothing to set there, so it stays yours').toEqual(['comp'])
  rack.go(rack.start)
  expect(yours(), 'a reset is the start').toEqual([])
})

it('what is yours can be given back, also where nothing seems to be left to change', async () => {
  // The compressor is right from the start, and meek would make no volume moves.
  const rack = await harness({
    measure: (s) => measured({ ...s, comp: GOAL.comp }),
    solve: async (s, unit) => (unit === 'level' ? { ...s, level: 4, moves: [] } : { ...s, [unit]: GOAL[unit] }),
  }).rack()
  const { type } = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  type('comp threshold -30')
  type('comp threshold 0')
  expect([[...rack.now().yours], type('reset'), [...rack.now().yours], type('reset')]).toEqual([['comp'], 'reset', [], '! reset: nothing was changed yet'])
  type('fader')
  rack.turn({ ...rack.desk.value, level: 3, riding: true }, 'level')
  type('fader moves off')
  type('eq')
  type('fader')
  await settle()
  expect([type('fader moves on'), [...rack.now().yours]]).toEqual(['fader  moves off → on', ['level']])
})
