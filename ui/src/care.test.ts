import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { page } from './fake-page'
import { deferred, song, tick } from './fixtures'
import { isSame } from './rack'
import type { Song } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

it('a deleted song comes back by undo, and a name that is taken is refused', async () => {
  const there = new Set(['Night train', 'Harbour'])
  const gone = new Set<string>()
  const calls: string[] = []
  const move = (verb: string, from: Set<string>, to: Set<string>) => async (name: string) => {
    calls.push(`${verb} ${name}`)
    from.delete(name)
    to.add(name)
    return { name }
  }
  const api = {
    song: async (name: string) => song(name),
    parts: async (name: string) => song(name),
    rename: async (name: string, to: string) => {
      calls.push(`rename ${name} to ${to}`)
      return { name: to }
    },
    remove: move('delete', there, gone),
    restore: move('restore', gone, there),
  }
  const meek = {
    refreshList: async () => {
      p.songs.value = [...there].map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null }))
      p.bin.value = { deleted: [...gone].map((name) => ({ name, days: 30 })), folder: '~/meek/deleted' }
    },
    open: async (name: string | null) => void (p.selected.value = name),
  }
  const p = page(undefined, [...there])
  Object.assign(p.meek, meek)
  Object.assign(p.meek.api, api)
  const said = async (text: string) => {
    p.type(text)
    await tick()
    await tick()
    return `${p.line.said.value.isWrong ? '! ' : ''}${p.line.said.value.text}`
  }

  expect(await said('delete night train')).toBe('delete Night train  undo brings it back. Kept 30 days in ~/meek/deleted')
  expect([p.selected.value, p.bin.value.deleted.length]).toEqual(['Harbour', 1])
  expect(await said('undo')).toBe('restore Night train')
  expect([...there].toSorted()).toEqual(['Harbour', 'Night train'])

  expect(await said('rename HARBOUR')).toBe('! rename: you already have Harbour. Pick another name')
  expect(await said('parts ')).toMatch('! parts: ')
  // Typed again with what came of it, a line still names only the song.
  expect(await said('rename Kite  it was Night train')).toBe('rename Kite  it was Night train')
  expect(calls).toEqual(['delete Night train', 'restore Night train', 'rename Night train to Kite'])
})

it('means exactly the song it is asked for, and leaves you where you went', async () => {
  const rack = await harness().rack()
  const names = ['Night', 'Night  train', 'Ｎight', 'Harbour']
  const calls: string[] = []
  const there = new Set(names)
  const answer = deferred<Song>()
  const p = page(undefined, names, 'Night', { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  const note = async (what: string) => {
    calls.push(what)
    return { name: what }
  }
  Object.assign(p.meek.api, {
    song: () => answer.promise,
    rename: async (from: string, to: string) => note(`${from} to ${to}`),
    remove: async (name: string) => {
      if (name === 'Harbour') there.delete(name)
      return note(`delete ${name}`)
    },
    restore: async (name: string) => {
      there.add(name)
      calls.push(`restore ${name}`)
      return { name }
    },
  })
  const listed = async () => void (p.songs.value = [...there].map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })))
  Object.assign(p.meek, { refreshList: listed, open: async (name: string | null) => void (p.selected.value = name), retell: (one: Song) => (p.selected.value = one.name) })
  const run = async (what: () => void) => {
    what()
    await tick()
    await tick()
  }

  // Two spaces and wide letters are part of a name, and a slip of the hand deletes nothing.
  await run(() => p.type('delete Night  train'))
  await run(() => p.line.give('delete', 'Ｎight'))
  await run(() => p.type('delete Night  trian'))
  expect(calls).toEqual(['delete Night  train', 'delete Ｎight'])

  // Right after a delete, `undo` brings the song back before it takes back a knob, and later the knob comes first.
  expect(p.type('fader level -6')).toMatch(/^fader {2}level/)
  await run(() => p.type('delete Harbour'))
  await run(() => p.type('undo'))
  expect(calls.at(-1)).toBe('restore Harbour')
  p.type('fader level -9')
  expect(p.type('undo')).toMatch(/^undo {2}fader/)

  // You renamed the open song and went to another one before the answer came.
  calls.length = 0
  p.selected.value = 'Night'
  await run(() => p.line.give('rename', 'My  song'))
  p.selected.value = 'Harbour'
  await run(() => answer.resolve(song('My  song')))
  expect([calls, p.selected.value]).toEqual([['Night to My  song'], 'Harbour'])

  // Deleting the open song goes on to the first one. Not while meek listens to it.
  p.adding.phase.value = { kind: 'measuring' }
  p.adding.reading.value = 'Harbour'
  expect(p.type('delete Harbour')).toBe('! delete: wait until meek has listened to Harbour')
  p.adding.phase.value = { kind: 'idle' }
  await run(() => p.type('delete Harbour'))
  expect(p.selected.value).toBe('Night')
})
