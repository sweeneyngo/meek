import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAudio } from './fake-audio'
import { GOAL, harness, settle } from './fake-brain'
import { page } from './fake-page'
import { chainOf } from './parts/stamps'
import { isSame } from './rack'
import type { Settings, Unit } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

/** Without the compressor, the voice needs less from the fader. */
const solve = async (s: Settings, unit: Unit): Promise<Settings> => (unit === 'level' ? { ...s, level: s.comp ? GOAL.level : 1, moves: GOAL.moves } : { ...s, [unit]: GOAL[unit] })

async function mix() {
  const rack = await harness({ solve }).rack()
  return { rack, ...page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }) }
}
/** Until meek has listened again, and has worked out what would help now. */
const listen = async () => {
  for (let i = 0; i < 6; i++) await settle()
}

it('taking everything that review suggests ends where a match ends, and each does what it says', async () => {
  const [matched, { rack, type, line, review }] = [await mix(), await mix()]
  matched.type('match')
  await listen()

  expect(review.advice.value).toBeNull()
  type('layout review')
  await listen()
  const all = () => review.advice.value ?? []
  const names = () => all().map(({ name }) => name)
  expect(names().toSorted()).toEqual(['comp', 'echo', 'eq', 'fader', 'verb'])
  const gains = all().map(({ fewer }) => fewer)
  expect(gains, 'best first').toEqual(gains.toSorted((a, b) => b - a))

  // The fader first, although every other block still moves it.
  const level = all().find(({ name }) => name === 'fader')
  expect(level?.changes).toEqual([{ name: 'level', was: '0.0 dB', is: '+1.0 dB' }, { name: 'moves', was: 'off', is: 'on' }])
  for (let next = level; next; next = all()[0]) {
    type(`match ${next.name}`)
    await listen()
    for (const { name, was, is } of next.changes) expect(line.said.value.text).toContain(`${next.name} ${name} ${was} → ${is}`)
  }
  expect(names()).toEqual([])
  const says = (one: typeof rack) => chainOf(one).map(({ name, value, word }) => `${name} ${value} ${word}`)
  expect(says(rack)).toEqual(says(matched.rack))
  expect(rack.desk.value).toEqual(matched.rack.desk.value)

  for (let i = 0; i < 5; i++) type('undo')
  await listen()
  expect(type('keep comp')).toBe('keep comp')
  expect([names().includes('comp'), review.kept.value]).toEqual([false, ['comp']])
  type('match eq')
  await listen()
  expect(names(), 'also once another block is set').not.toContain('comp')
  type('comp ratio 2')
  await listen()
  expect(names(), 'until you turn it').toContain('comp')
  expect(type('keep eq')).toBe('! keep: eq is as close as it gets')
})
