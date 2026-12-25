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
  const there = new Set(['Night', 'Night  train', 'Night train', 'Ｎight', 'Harbour', 'Kite'])
  const calls: string[] = []
  const songAnswer = deferred<Song>()
  let renamed = Promise.resolve()
  const p = page(undefined, [...there], 'Harbour', { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  Object.assign(p.meek.api, {
    song: () => songAnswer.promise,
    rename: async (from: string, to: string) => {
      calls.push(`${from} to ${to}`)
      await renamed
      return { name: to }
    },
    parts: async (name: string) => {
      calls.push(`parts of ${name}`)
      return song(name)
    },
    remove: async (name: string) => {
      calls.push(`delete ${name}`)
      there.delete(name)
      return { name }
    },
    restore: async (name: string, at?: number) => {
      calls.push(`restore ${name}${at === undefined ? '' : ` of ${at}`}`)
      there.add(name)
      return { name }
    },
  })
  const listed = async () => void (p.songs.value = [...there].map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })))
  Object.assign(p.meek, { refreshList: listed, open: async (name: string | null) => void (p.selected.value = name), retell: (one: Song) => (p.selected.value = one.name) })
  const run = async (what: () => unknown) => {
    what()
    await tick()
    await tick()
  }
  const last = (n: number) => calls.slice(-n)

  // A part of a name is nothing, and neither are other spaces or wide letters. Capitals are all that may differ.
  await run(() => p.type('delete ki'))
  await run(() => p.type('delete night train'))
  await run(() => p.type('delete Night  trian'))
  // Tab makes the name of it, for Enter to take.
  p.line.open('delete ki')
  p.line.press({ key: 'Tab', shiftKey: false, repeat: false, isComposing: false, keyCode: 9 })
  expect([p.line.typed.value, calls]).toEqual(['delete Kite', ['delete Night train']])
  await run(() => p.type('delete Night'))
  await run(() => p.type('delete Night'))
  expect(calls).toEqual(['delete Night train', 'delete Night'])

  // `undo` brings back one delete after another, and stays on the song you are on.
  await run(() => p.type('undo'))
  await run(() => p.type('undo'))
  expect([last(2), p.selected.value]).toEqual([['restore Night', 'restore Night train'], 'Harbour'])
  // It goes back to a song only if you were on it when it went, and the list stays open on the way.
  p.adding.shown.value = 'songs'
  await run(() => p.type('delete Harbour'))
  p.went.value = []
  await run(() => p.type('undo'))
  expect([p.selected.value, p.went.value]).toEqual(['Harbour', ['Harbour', 'songs']])
  p.adding.shown.value = null

  // A turned knob comes after the delete, so `undo` is for the knob again. Two quick presses are one.
  await run(() => [p.line.give('delete', 'Kite'), p.line.give('delete', 'Kite')])
  expect(last(2)).toEqual(['restore Harbour', 'delete Kite'])
  // The same for another song is not the same.
  const was = [p.view.value, p.selected.value] as const
  await run(() => [p.care.parts('again'), (p.view.value = { kind: 'song', song: song('Night') }), p.care.parts('again')])
  expect(last(2)).toEqual(['parts of Night train', 'parts of Night'])
  ;[p.view.value, p.selected.value] = was
  expect(p.type('fader lvel -6')).toMatch(/^! /)
  await run(() => p.type('undo'))
  expect(last(1)).toEqual(['restore Kite'])
  await run(() => p.type('delete Kite'))
  expect(p.type('fader level -6')).toMatch(/^fader {2}level/)
  expect(p.type('undo')).toMatch(/^undo {2}fader/)
  p.bin.value = { deleted: [{ name: 'Kite', days: 30, at: 7 }], folder: 'deleted' }
  await run(() => p.care.restore('Kite', 7))
  expect(last(1)).toEqual(['restore Kite of 7'])

  // You renamed the open song and went to another one before meek had read it under its new name.
  await run(() => p.line.give('rename', 'My  song'))
  p.selected.value = 'Kite'
  await run(() => songAnswer.resolve(song('My  song')))
  expect([last(1), p.selected.value]).toEqual([['Harbour to My  song'], 'Kite'])
  // Or before it was renamed at all, to a song that is still loading.
  const rename = deferred<undefined>()
  renamed = rename.promise
  await run(() => p.line.give('rename', 'Other'))
  p.selected.value = 'Night'
  p.view.value = { kind: 'loading' }
  await run(() => rename.resolve(undefined))
  expect(p.selected.value).toBe('Night')

  // Deleting the open song goes on to the first one. Not while meek listens to it.
  p.adding.phase.value = { kind: 'measuring' }
  p.adding.reading.value = 'Night'
  expect(p.type('delete Night')).toBe('! delete: wait until meek has listened to Night')
  p.adding.phase.value = { kind: 'idle' }
  await run(() => p.type('delete Night'))
  expect(p.selected.value).toBe(p.songs.value[0]?.name)
})
