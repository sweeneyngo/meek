import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { changesIn } from './blocks'
import { installAudio } from './fake-audio'
import { GOAL, harness, settle } from './fake-brain'
import { page } from './fake-page'
import { chainOf } from './parts/stamps'
import { isSame } from './rack'
import type { Settings, Unit } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

/** Without the compressor, the voice needs less from the fader. An EQ that is worked out once more comes out a little different, as core's does. */
async function solve(s: Settings, unit: Unit): Promise<Settings> {
  if (unit === 'level') return { ...s, level: s.comp ? GOAL.level : 1, moves: GOAL.moves }
  return { ...s, [unit]: unit === 'eq' ? GOAL.eq.map((band) => ({ ...band, gain: band.gain + 0.1 })) : GOAL[unit] }
}

async function mix() {
  const { asked, rack: open } = harness({ solve })
  const rack = await open()
  return { rack, asked, ...page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }) }
}
/** Until meek has listened again, and has worked out what would help now. */
const listen = async () => {
  for (let i = 0; i < 6; i++) await settle()
}

it('taking everything that review suggests ends where a match ends, and each does what it says', async () => {
  const [matched, { rack, asked, type, line, review }] = [await mix(), await mix()]
  matched.type('match')
  await listen()

  expect(review.advice.value).toBeNull()
  type('layout review')
  await listen()
  const all = () => review.advice.value ?? []
  const names = () => all().map(({ name }) => name)
  expect(names().toSorted()).toEqual(['comp', 'echo', 'eq', 'fader', 'verb'])
  // The fader first, although every other block still moves it.
  const level = all().find(({ name }) => name === 'fader')
  expect(level?.fewer, 'as many as are heard to go, and the level isn’t right yet').toBe(1)
  expect(level?.changes).toEqual([{ name: 'level', was: '0.0 dB', is: '+1.0 dB' }, { name: 'moves', was: 'off', is: 'on' }])
  /** The open block has its targets right beside the suggestion. */
  const isTheSame = () => {
    const unit = rack.open.value
    const card = all().find((one) => one.unit === unit)
    expect(card?.changes, unit).toEqual(changesIn(unit, rack.desk.value, rack.marks.value))
  }
  isTheSame()
  type('fader')
  await listen()
  isTheSame()
  type('comp threshold -30')
  await listen()
  isTheSame()
  const best = all().map(({ name, changes, fewer }) => [name, changes[0]?.is, fewer])[0]
  expect(best, 'it goes by what was typed for another block, and best first').toEqual(['fader', '+4.0 dB', 2])
  const before = asked.length
  type('comp')
  await listen()
  expect(asked.length - before, 'opening a block that was turned is no reason to work everything out again').toBe(0)
  type('undo')
  await listen()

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
