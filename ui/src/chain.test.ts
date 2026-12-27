import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { brainWith } from './brain'
import { type Block, type Chain, FIVE, ID, blockIn, fromSettings, soundOf, toCore, toSettings, withSets, works } from './chain'
import { deskOf, turned } from './desk'
import { fakeSong } from './fake-song'
import { ALL, namesIn } from './kinds/all'
import { loadRig } from './rig'
import type { Band, CoreChain, Report, Settings } from './types'

const wasm = new Uint8Array(readFileSync(new URL('./meek.wasm', import.meta.url))).buffer

/** meek's own rules with a song open: asked by the page about chains, and as they are, about settings too. */
async function core() {
  const rig = await loadRig(wasm)
  const brain = brainWith({ send: async (body) => ('open' in body ? rig.open(body.open) : rig.ask(body.question)), close: () => undefined })
  type Heard = { report: Report; tone: { orig: number[]; yours: number[] }; rests: number[] }
  const ask = <T>(question: Parameters<typeof rig.ask>[0]): T => JSON.parse(JSON.stringify(rig.ask(question).value))
  const play = (about: { settings: Settings } | { chain: CoreChain }) => ask<Heard>({ ask: 'play', ...about })
  await brain.open(await fakeSong({ open: brain.open, play: async (settings) => play({ settings }) }))
  return { ask, play, brain }
}

const COMP = { id: 6, on: true, lock: false, unit: 'comp' as const, set: { threshold: -30, ratio: 2 } }

describe('a chain', () => {
  it('gets the same answers from core as its settings do', async () => {
    const { ask, play, brain } = await core()
    const recipe = ask<Settings>({ ask: 'recipe' })
    const chain = await brain.recipe(FIVE)
    expect(chain).toEqual(fromSettings(recipe))
    const one = await brain.play(chain)
    expect(play({ settings: recipe })).toMatchObject({ report: one.report, tone: one.tone })
    for (const unit of namesIn(ALL)) {
      // A block that is off is no different from one that isn't there, and its knobs are no part of the question.
      const others = chain.map((b) => (b.unit === unit ? { ...b, on: false } : b))
      const found = await brain.solve(others, ID[unit])
      const said = fromSettings(ask<Settings>({ ask: 'solve', settings: toSettings(others), unit }))
      expect(found.set, unit).toEqual(blockIn(said, ID[unit]).set)
      expect(works({ ...found, on: true }), `the song needs its ${unit}`).toBe(true)
    }
    // Core leaves the knobs of what it has no use for where they were, and a mark there would say your own ratio.
    const second = { ...COMP, set: { threshold: -20, ratio: 10 } }
    const two = [...chain.slice(0, 2), second, ...chain.slice(2)]
    expect(await brain.solve(two, COMP.id)).toEqual({ ...second, set: ALL.comp.rest })
    // Each compressor has curves of its own, and the first one's are shown.
    const both = await brain.play(two)
    expect([both.gain.length, both.gain.every((x, i) => x === one.gain[i])], 'a second one is heard, and makes the song no longer').toEqual([one.gain.length, false])
    expect(both.cut).toEqual(one.cut)
  })

  it('counts the same blocks as doing nothing as core does', async () => {
    const { play } = await core()
    const band = (kind: Band['kind'], gain: number): Band => ({ kind, freq: 5000, gain, bw: 1 })
    const at = <U extends Block['unit']>(unit: U, set: Extract<Block, { unit: U }>['set']) => ({ on: true, lock: false, unit, set })
    const { room, delay } = { room: ALL.room.rest, delay: ALL.delay.rest }
    const edges = [
      at('eq', [band('bell', 0), band('high shelf', -0.04)]), at('eq', [band('bell', 0), band('high shelf', -0.06)]), at('eq', [band('high cut', 0)]),
      at('comp', { threshold: -0.1, ratio: 4 }), at('comp', { threshold: -30, ratio: 1.02 }), at('comp', { threshold: -0.11, ratio: 1.03 }),
      at('room', { ...room, send: -39.81 }), at('room', { ...room, send: -39.79 }),
      at('delay', { ...delay, level: -39.81 }), at('delay', { ...delay, level: -39.79 }),
    ]
    const moves: [number, number, number][] = [[1, 2, 3]]
    const faders = [{ level: 0, riding: false, moves }, { level: 0.1, riding: false, moves }, { level: 0, riding: true, moves }, { level: 0, riding: true, moves: [] }]
    for (const set of faders) {
      const chain = [...edges, at('level', set)].map((b, i): Block => ({ ...b, id: i + 1 }))
      expect(chain.filter((b) => !works(b)).map(({ id }) => id)).toEqual(play({ chain: toCore(chain) }).rests)
    }
  })

  it('goes by the ids of its blocks, also with two of a kind', () => {
    const two: Chain = [...FIVE.slice(0, 2), { ...COMP, lock: true }, ...FIVE.slice(2)]
    const set = withSets(two, [{ ...COMP, on: false, set: { threshold: -12, ratio: 3 } }])
    expect(set.map(({ id }) => id)).toEqual([1, 2, 6, 3, 4, 5])
    expect([blockIn(set, 2), blockIn(set, 6)], 'an answer turns knobs, and no switch').toEqual([blockIn(two, 2), { ...COMP, lock: true, set: { threshold: -12, ratio: 3 } }])
    expect(() => blockIn(two, 7)).toThrow('no block has the id 7')
    // Settings have room for one, and what does nothing is none.
    expect(toSettings(two).comp).toEqual(COMP.set)
    const other = withSets(two, [{ ...COMP, id: 2, set: { threshold: 0, ratio: 9 } }])
    expect(soundOf(other), 'nor is that a difference').toEqual(soundOf(two))
  })

  it('keeps what core gave a block in a part of the song, but for the very knob that you turn, until it is turned back', async () => {
    const yours = { part: 'Bridge', set: { send: -12 } }
    const own = [{ part: 'Chorus', set: { send: -8, decay: 2.4 }, auto: ['send', 'decay'] }, yours]
    const five = toCore(FIVE)
    const value = { ...five, sends: five.sends.map((b) => (b.id === ID.room ? { ...b, own } : b)) }
    const found = await brainWith({ send: async () => ({ value, floats: new Float32Array() }), close: () => undefined }).recipe(FIVE)
    const desk = deskOf(found)
    const set = (room: Partial<typeof desk.room>) => withSets(found, [turned(blockIn(found, ID.room), { ...desk, room: { ...desk.room, ...room } })])
    const chorus = (knob: string, to: number) => [{ part: 'Chorus', set: { [knob]: to }, auto: [knob] }, yours]
    const back = toCore(set({ send: -20 }))
    expect(back.sends.map((b) => [b.set, b.own])).toEqual([[{ ...ALL.room.rest, send: -20 }, chorus('decay', 2.4)], [ALL.delay.rest, undefined]])
    expect([set({ decay: 3 }), set({ width: 0.5 }), set({})].map((chain) => toCore(chain).sends[0]?.own)).toEqual([chorus('send', -8), own, own])
    expect(soundOf(found), 'only the parts have any, and that is heard').not.toEqual(soundOf(FIVE))
  })
})
