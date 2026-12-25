import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAudio } from './fake-audio'
import { page } from './fake-page'
import { song, tick } from './fixtures'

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
