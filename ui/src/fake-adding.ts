import { vi } from 'vitest'
import { computed, ref } from 'vue'
import AddPane from './AddPane.vue'
import paneText from './AddPane.vue?raw'
import { addingCommands, createAdding } from './adding'
import { Refused, type Role } from './api'
import { draws, mounted } from './fake-dom'
import { type Deferred, deferred, song as blank, tick } from './fixtures'
import { type Command, createLine } from './line'
import Button from './parts/Button.vue'
import buttonText from './parts/Button.vue?raw'
import FileDrop from './parts/FileDrop.vue'
import fileDropText from './parts/FileDrop.vue?raw'
import NewSong from './parts/NewSong.vue'
import newSongText from './parts/NewSong.vue?raw'
import Pane from './parts/Pane.vue'
import frameText from './parts/Pane.vue?raw'
import Rows from './parts/Rows.vue'
import rowsText from './parts/Rows.vue?raw'
import SongList from './parts/SongList.vue'
import listText from './parts/SongList.vue?raw'
import Words from './parts/Words.vue'
import wordsText from './parts/Words.vue?raw'
import YourVocal from './parts/YourVocal.vue'
import yourVocalText from './parts/YourVocal.vue?raw'
import { createSession } from './session'
import { createTakes } from './takes'
import TakesPane from './TakesPane.vue'
import takesText from './TakesPane.vue?raw'
import type { Damaged, Song, SongSummary, Source } from './types'

/** What the page hears from the window. `first` is what it hears before the part that is dropped on. */
export const heard: Record<string, (e: object) => void> = {}

/** Has every part on the pane drawn, and the window heard. Before all tests. */
export function drawPane() {
  draws([AddPane, paneText], [Pane, frameText], [NewSong, newSongText], [SongList, listText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText], [TakesPane, takesText], [Rows, rowsText])
  vi.stubGlobal('window', { addEventListener: (name: string, hears: (e: object) => void, first?: boolean) => (heard[first ? `${name} first` : name] = hears), removeEventListener: () => undefined })
}

export const file = (name: string) => new File(['x'], name)
/** Something from outside, dragged over the page or dropped on it. */
export async function drag(name: 'dragover' | 'drop', ...files: File[]) {
  const prevented = vi.fn()
  const e = { dataTransfer: { types: ['Files'], files }, defaultPrevented: false, preventDefault: prevented }
  heard[`${name} first`]?.(e)
  heard[name]?.(e)
  await tick()
  return prevented.mock.calls.length > 0
}

const summary = ([name, { damaged, wrong }]: [string, Partial<Song>]): SongSummary => ({ name, wrong: wrong ?? null, phrases: 0, checked: null, level: null, fixes: null, damaged: damaged ?? null })

/** A meek with these songs. It writes down what it is asked, and answers a measurement when the test says so. */
export function fakeMeek(songs: Record<string, Partial<Song>>) {
  const calls: string[] = []
  const later: Record<'reference' | 'check', Deferred<Song> | undefined> = { reference: undefined, check: undefined }
  const server = {
    songs: async () => ({ songs: Object.entries(songs).map(summary), house: 0 }),
    song: async (name: string) => {
      const damaged: Damaged | null | undefined = songs[name]?.damaged
      if (damaged?.what === 'song') throw new Refused('cut off', { damaged })
      return blank(name, songs[name])
    },
    upload: async (_: string, role: Role) => {
      calls.push(`upload ${role}`)
      return { bytes: 1 }
    },
    reference: (name: string, { sections, sent, swap }: { sections: string; sent?: readonly Role[]; swap?: boolean }) => {
      calls.push(`reference ${name} ${sections}${sent ? ` with only ${sent.join()}` : ''}${swap ? ' swapped' : ''}`.trim())
      later.reference = deferred<Song>()
      return later.reference.promise
    },
    anyway: async (name: string) => {
      calls.push(`anyway ${name}`)
      songs[name] = { ...songs[name], wrong: null }
      return blank(name, songs[name])
    },
    check: (name: string, source: Source) => {
      calls.push(`check ${name} ${source}`)
      later.check = deferred<Song>()
      return later.check.promise
    },
  }
  /** The measurement that waits is done, and the song is what it says from now on. */
  async function done(which: 'reference' | 'check', name: string, song: Partial<Song> = {}) {
    songs[name] = song
    later[which]?.resolve(blank(name, song))
    await tick()
    await tick()
  }
  return { server, calls, later, done }
}

async function escape() {
  heard['keydown']?.({ key: 'Escape', defaultPrevented: false })
  await tick()
}

/** The pane on a page with that meek, with a song open or none. */
export async function paneOn({ server }: ReturnType<typeof fakeMeek>, first: string | null = null) {
  const session = createSession(server, { load: () => undefined })
  const adding = createAdding({ api: server, session, goTo: (name) => void session.open(name) })
  await session.refreshList()
  await session.open(first)
  const song: Command = { verb: 'song', takes: '<name>', about: '', run: (name) => void session.open(name) }
  const line = createLine([song, ...addingCommands({ view: session.view, adding })])
  const takes = createTakes(computed(() => (session.view.value.kind === 'song' ? session.view.value.song : null)))
  const page = mounted(AddPane, { adding, care: { bin: ref({ deleted: [], folder: '' }) }, takes, line, isFree: false })
  /** What a command or a press does is on the screen a moment later. */
  async function act(verb: string, value = '') {
    line.act(verb, value)
    await tick()
  }
  async function press(says: string) {
    await page.press(says)
    await tick()
  }
  async function listen(...files: string[]) {
    for (const [i, name] of files.entries()) await page.pick(i, name)
    await page.fire(page.tagged('form')[0], 'onSubmit')
    await tick()
  }
  return { ...page, adding, session, line, act, press, listen, escape }
}
