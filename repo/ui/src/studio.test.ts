import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { heard, installAudio, nodesOf } from './fake-audio'
import { GOAL, fakeBrain } from './fake-brain'
import { deferred, song, tick } from './fixtures'
import { createStudio } from './studio'
import type { Song } from './types'

let card: ReturnType<typeof installAudio>
let clock = 0

beforeEach(() => {
  card = installAudio(60)
  clock = 0
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}

function harness(songs: Record<string, Partial<Song>> = {}, rig: () => Promise<ArrayBuffer> = async () => new ArrayBuffer(0)) {
  const closed: number[] = []
  let brains = 0
  const api = {
    songs: async () => ({ songs: [], house: 0 }),
    song: async (name: string) => song(name, songs[name]),
    upload: async () => ({ bytes: 1 }),
    reference: async (name: string) => song(name),
    check: async (name: string) => song(name),
    rig,
    audio: (s: Song, which: string) => `/api/songs/${s.name}/audio/${which}`,
  }
  const studio = createStudio(api, () => {
    const mine = ++brains
    return fakeBrain({ close: () => closed.push(mine) }).brain
  })
  const ready = () => {
    const state = studio.rack.value
    if (state.kind !== 'ready') throw new Error(`the rack is ${state.kind}`)
    return state.rack
  }
  return { studio, ready, closed }
}

const shelves = () => nodesOf(card.context(), 'filter').filter((n) => n.gain.value !== 0 && n.type === 'highshelf').length

describe('studio', () => {
  it('opens a song just before its first line, ready to play', async () => {
    const { studio, ready } = harness()
    await studio.session.open('A')
    expect(studio.rack.value.kind).toBe('opening')
    await settle()
    expect(studio.sound.time.value).toBe(4.5)
    expect(ready().words.value.eq.word).toBe('Dull')
    await studio.sound.play()
    expect(heard(card.context())).toEqual(['inst', 'vocal'])
  })

  it('leaves nothing of one song in the next, not even a knob that is still turning', async () => {
    const { studio, ready, closed } = harness()
    await studio.session.open('A')
    await settle()
    await ready().fix('eq')
    clock = 450
    card.run(0)
    await studio.session.open('B')
    await settle()
    clock = 900
    card.run(0)
    await settle()
    await studio.sound.play()
    expect(shelves(), 'B has not been touched').toBe(0)
    expect(closed).toEqual([1])
    await ready().fix('eq')
    clock = 1800
    card.run(0)
    await settle()
    expect(shelves()).toBe(GOAL.eq.length)
  })

  it('has nothing to open for a song without a checked vocal', async () => {
    const { studio } = harness({ A: { rig: false } })
    await studio.session.open('A')
    await settle()
    expect(studio.rack.value.kind).toBe('none')
  })

  it('says why a song would not open, unless you have moved on', async () => {
    const answers = [deferred<ArrayBuffer>(), deferred<ArrayBuffer>()]
    let asked = 0
    const { studio } = harness({}, () => (answers[asked++] ?? deferred<ArrayBuffer>()).promise)
    await studio.session.open('A')
    await settle()
    await studio.session.open('B')
    await settle()
    answers[0]?.reject(new Error('A is broken'))
    await settle()
    expect(studio.rack.value.kind).toBe('opening')
    answers[1]?.reject(new Error('B is broken'))
    await settle()
    expect(studio.rack.value).toEqual({ kind: 'failed', message: 'B is broken' })
  })
})
