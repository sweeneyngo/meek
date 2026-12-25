import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import AddPane from './AddPane.vue'
import paneText from './AddPane.vue?raw'
import { addingCommands, createAdding } from './adding'
import { Refused, type Role } from './api'
import { draws, mounted } from './fake-dom'
import { deferred, song as blank, tick } from './fixtures'
import { createLine } from './line'
import Button from './parts/Button.vue'
import buttonText from './parts/Button.vue?raw'
import FileDrop from './parts/FileDrop.vue'
import fileDropText from './parts/FileDrop.vue?raw'
import NewSong from './parts/NewSong.vue'
import newSongText from './parts/NewSong.vue?raw'
import Pane from './parts/Pane.vue'
import frameText from './parts/Pane.vue?raw'
import Words from './parts/Words.vue'
import wordsText from './parts/Words.vue?raw'
import YourVocal from './parts/YourVocal.vue'
import yourVocalText from './parts/YourVocal.vue?raw'
import { createSession } from './session'
import type { Song, Source } from './types'

/** What the page hears from the window. */
const heard: Record<string, (e: object) => void> = {}

beforeAll(() => {
  draws([AddPane, paneText], [Pane, frameText], [NewSong, newSongText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText])
  vi.stubGlobal('window', { addEventListener: (name: string, hears: (e: object) => void) => (heard[name] = hears), removeEventListener: () => {} })
})
afterAll(() => void vi.unstubAllGlobals())

/** Something from outside, dragged over the page or dropped on it. */
async function drag(name: 'dragover' | 'drop', file: File) {
  const prevented = vi.fn()
  heard[name]?.({ dataTransfer: { types: ['Files'], files: [file] }, defaultPrevented: false, preventDefault: prevented })
  await tick()
  return prevented.mock.calls.length > 0
}

it('a song is added and a vocal checked without leaving the page, and what is refused is said on its own row', async () => {
  const calls: string[] = []
  const [measured, made] = [deferred<Song>(), blank('night-train')]
  let refusals = 1
  const server = {
    songs: async () => ({ songs: [], house: 0 }),
    song: async () => made,
    upload: async (_: string, role: Role) => {
      calls.push(`upload ${role}`)
      return { bytes: 1 }
    },
    reference: () => {
      calls.push('reference')
      return refusals-- > 0 ? Promise.reject(new Refused("The off-vocal can't be read.", { file: 'inst' })) : measured.promise
    },
    check: async (_: string, source: Source) => {
      calls.push(`check ${source}`)
      return made
    },
  }
  const session = createSession(server, { load: () => {} })
  await session.open(null)
  const adding = createAdding({ api: server, session, goTo: (name) => void session.open(name) })
  const line = createLine(addingCommands({ view: session.view, adding }))
  const page = mounted(AddPane, { adding, line })
  const listen = () => page.fire(page.tagged('form')[0], 'onSubmit')

  // With no song there is, a new one is what there is to do.
  await page.pick(0, 'night-train.wav')
  await page.pick(1, 'off.wav')
  await listen()
  await tick()
  expect(page.saidIn("The off-vocal can't be read.")).toEqual([false, true, false])

  await page.fire(page.places()[1], 'onDrop', { dataTransfer: { files: [new File(['x'], 'off-2.wav')] } })
  expect(page.saidIn("The off-vocal can't be read.")).toEqual([false, false, false])
  await listen()
  await tick()
  expect(page.text()).toContain('listening to it')
  // Nothing starts it a second time, not the form and not a call that gets past it.
  await listen()
  void adding.listen('night-train', { full: new File([], 'a.wav'), inst: new File([], 'b.wav'), stem: null }, '')
  await tick()
  expect(calls.splice(0)).toEqual(['upload full', 'upload inst', 'reference', 'upload full', 'upload inst', 'reference'])

  measured.resolve(made)
  await tick()
  await tick()
  expect(page.text()).toContain('Your vocal for night-train')

  // Beside the part, and still not for the browser.
  const vocal = new File(['x'], 'take-02.wav')
  expect([await drag('dragover', vocal), await drag('drop', vocal)]).toEqual([true, true])
  expect(calls).toEqual(['upload yours', 'check vocal'])
  expect([line.said.value.text, adding.shown.value]).toEqual(['vocal take-02.wav', null])
})
