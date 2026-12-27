import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toRaw } from 'vue'
import { Refused } from './api'
import { installAudio } from './fake-audio'
import { harness, settle } from './fake-brain'
import { LIVE, bench, file, taken } from './fake-finish'
import { deferred, song } from './fixtures'
import { isSame } from './rack'
import type { Song } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

it('a finished song is still there when it is opened again: as you left it, to play and to save', async () => {
  const here = await bench()
  const { type, asked, answer, you, view, opened, finishing, meek, line, left, rack: first } = here
  const told: string[] = []
  meek.api.saved = async (name, { take, id }) => {
    told.push(`${name} ${take} ${id}`)
    return { name }
  }
  ;['comp ratio 2', 'fader level 6', 'keep verb', 'bypass echo', 'finish'].forEach(type)
  await answer('finished')
  type('fader moves off')
  type('comp ratio 3')
  type('finish')
  await answer('finished 2')
  const { saved } = meek.api
  meek.api.saved = () => Promise.reject(new Error('meek doesn’t answer'))
  expect([type('save'), finishing.text.value]).toEqual([line.said.value.text, 'save again'])
  await settle()
  meek.api.saved = saved
  type('save')
  await settle()
  expect([type('save'), told], 'the next press tells it, and once').toEqual([line.said.value.text, ['night-train v2 finished 2']])
  const [was, sent] = [first.now(), asked.at(-1)]
  // What the server says of it is what it has answered, and what it was told since.
  const kept: Song = structuredClone(view.value.kind === 'song' ? toRaw(view.value.song) : song('none'))
  if (kept.finished) kept.finished.saved = true

  /** Away, and back with the blocks as they are at first. */
  async function openAgain(now = kept) {
    opened.value = { kind: 'none' }
    view.value = taken('v1', 'kite')
    view.value = { kind: 'loading' }
    await settle()
    line.said.value = { text: 'song', isWrong: false }
    view.value = { kind: 'song', song: now }
    const rack = await harness().rack()
    opened.value = { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }
    return rack
  }
  const { finished } = meek.api
  const file2 = deferred<Blob>()
  meek.api.finished = () => file2.promise
  const rack = await openAgain()
  expect([you(), finishing.text.value, type('save'), type('finish')], 'its file is on its way').toEqual([LIVE, 'save again', '! save: wait until your song is here', 'finish  your song is on its way'])
  file2.resolve(new Blob(['finished 2']))
  await settle()
  expect([isSame(rack.now(), was), you(), finishing.text.value, finishing.title.value, finishing.hasPane.value]).toEqual([true, file('finished 2'), 'save again', 'finished', true])
  expect([line.said.value.text, told.length], 'nothing was lost, and it was saved already').toEqual(['finish  your song is on its way', 1])

  // What was yours and what you keep is that again, so the next song is made from the same.
  type('comp ratio 4')
  type('comp ratio 3')
  expect([you(), type('comp ratio 5').startsWith('comp  ratio')]).toEqual([file('finished 2'), true])
  type('finish')
  expect(asked.at(-1)).toEqual({ ...sent, chain: { ...sent?.chain, steps: sent?.chain.steps.map((b) => (b.kind === 'comp' ? { ...b, set: { ...b.set, ratio: 5 } } : b)) } })
  expect(type('fader moves on')).toBe('fader  moves off → on')

  meek.api.finished = finished
  const again = await openAgain()
  await settle()
  expect([line.said.value.text, you()]).toEqual(['song night-train  as you finished it. what you turned after that is gone', file('finished 2')])
  type('undo')
  expect([isSame(again.now(), again.start), you(), finishing.text.value], 'the take as you dropped it').toEqual([true, LIVE, 'finish'])
  type('redo')
  expect([you(), left.size]).toEqual([file('finished 2'), 0])

  // A newer song that was made while the page went has what you had turned, so nothing is gone.
  type('comp ratio 7')
  await openAgain({ ...kept, ...(kept.finished && { finished: { ...kept.finished, id: 'finished 2b' } }) })
  await settle()
  expect(line.said.value.text).toBe('song')

  // An older file that is slow doesn't take the place of what was finished meanwhile.
  const slow = deferred<Blob>()
  meek.api.finished = async (_, id) => (id === 'finished 3' ? new Blob([id]) : slow.promise)
  await openAgain()
  type('comp ratio 6')
  type('finish')
  await answer('finished 3')
  slow.resolve(new Blob(['finished 2']))
  await settle()
  expect(you()).toBe(file('finished 3'))
  type('comp ratio 3')

  // It may have been made anew while the page was loaded. Then that one is opened.
  meek.api.finished = () => Promise.reject(new Refused('gone'))
  meek.api.song = async () => ({ ...kept, ...(kept.finished && { finished: { ...kept.finished, id: 'finished 4' } }) })
  await openAgain()
  await settle()
  expect([here.reopened.value, line.said.value.text.includes('opened')]).toEqual([['night-train'], false])
  // Or its file is gone. How it was made is still known.
  meek.api.song = async () => kept
  const bare = await openAgain()
  await settle()
  expect([line.said.value.text, isSame(bare.now(), was), you(), finishing.text.value]).toEqual(['song night-train  its finished song can’t be opened. finish makes it again', true, LIVE, 'finish'])
})
