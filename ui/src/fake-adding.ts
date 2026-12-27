import { vi } from 'vitest'
import { computed, ref, shallowRef } from 'vue'
import AddPane from './AddPane.vue'
import paneText from './AddPane.vue?raw'
import CoverPane from './CoverPane.vue'
import coverText from './CoverPane.vue?raw'
import { type Form, coverCommands, finishNew } from './covering'
import { addingCommands, createAdding } from './adding'
import { Refused, type Role } from './api'
import { draws, mounted } from './fake-dom'
import { type Deferred, deferred, song as blank, tick } from './fixtures'
import { type Command, createLine } from './line'
import Button from './parts/Button.vue'
import buttonText from './parts/Button.vue?raw'
import FileDrop from './parts/FileDrop.vue'
import fileDropText from './parts/FileDrop.vue?raw'
import Lane from './parts/Lane.vue'
import laneText from './parts/Lane.vue?raw'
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
import type { Opened } from './racks'
import { createSession } from './session'
import { createTakes } from './takes'
import TakesPane from './TakesPane.vue'
import takesText from './TakesPane.vue?raw'
import type { Damaged, Is, Song, SongSummary, Source, Tray, TrayFile } from './types'

/** What the page hears from the window. `first` is what it hears before the part that is dropped on. */
export const heard: Record<string, (e: object) => void> = {}

/** Has every part on the pane drawn, and the window heard. Before all tests. */
export function drawPane() {
  draws([AddPane, paneText], [CoverPane, coverText], [Lane, laneText], [Pane, frameText], [NewSong, newSongText], [SongList, listText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText], [TakesPane, takesText], [Rows, rowsText])
  // A lane shows its file at once.
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = vi.fn() })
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

const HAS: [RegExp, Is, string][] = [[/off|karaoke/, 'off-vocal', 'the same music, without the singer'], [/memo|take/, 'you', 'a voice alone'], [/mix/, 'cover', ''], [/mp3$/, 'original', 'the singer is in this one']]
const placeOf = (name: string) => HAS.find(([has]) => has.test(name.toLowerCase()))
const OTHER = 'this is other music than the original’s'
/** What is wrong with a file by its name. */
function wrongWith(name: string): string | null {
  if (!placeOf(name)) return 'this can’t be read'
  if (name.includes('mix')) return 'the music is in it too'
  return name.includes('karaoke') ? OTHER : null
}
/** The song that has these two files already. */
const knownIn = (names: readonly string[], songs: Record<string, Partial<Song>>, name: string | null) => (names.includes('same off.wav') && name !== null && name in songs ? name : null)
/** What meek says of files that wait, which goes by their names here. `turned` is what somebody has said of one. */
function fakeTray(calls: string[], songs: Record<string, Partial<Song>>) {
  let [id, files, turned]: [number, { n: number; name: string }[], Map<number, Is>] = [0, [], new Map()]
  function told(): Tray {
    const all = files.map(({ n, name }): TrayFile => {
      const [, found = null, says = ''] = placeOf(name) ?? []
      const said = turned.get(n)
      return { n, file: name, is: said ?? found, by: said ? 'you' : 'sound', says: said ? 'you said so' : says, wrong: wrongWith(name), seconds: 1, outline: [0, -3] }
    })
    const missing = (['original', 'off-vocal', 'you'] as const).filter((one) => all.every(({ is }) => is !== one))
    const name = all.find(({ is }) => is === 'original')?.file.replace(/\.\w+$/, '') ?? null
    return { id: String(id), files: all, says: missing.length > 0 ? `${missing.length} missing` : 'all three are here', ask: null, missing, wrong: all.some(({ wrong }) => wrong === OTHER) ? 'strangers' : null, name, taken: name !== null && name in songs ? name : null, known: knownIn(all.map(({ file: one }) => one), songs, name), fps: 20, lag: 0 }
  }
  const after = async (what: string, change: () => void) => {
    calls.push(what)
    change()
    id += 1
    return told()
  }
  return {
    tray: async () => told(),
    hold: (n: number, { name }: File) => after(`hold ${n} ${name}`, () => (files = [...files.filter((one) => one.n !== n), { n, name }])),
    say: (n: number, is: Is | null) => after(`say ${n} ${is ?? 'nothing'}`, () => (is === null ? turned.clear() : turned.set(n, is))),
    leave: (n: number) => after(`leave ${n}`, () => (files = files.filter((one) => one.n !== n))),
    empty: () => after('empty', () => (files = [])),
    again: (song: string) => after(`again ${song}`, () => (files = [{ n: 1, name: `${song}.mp3` }, { n: 2, name: 'same off.wav' }])),
    async make({ name, sections, anyway, unsung }: { name: string; sections: string; anyway: boolean; unsung: boolean }) {
      calls.push(`make ${name}${sections === '' ? '' : ` ${sections}`}${anyway ? ' anyway' : ''}${unsung ? ' unsung' : ''}`)
      if (told().wrong !== null && !anyway) throw new Refused(OTHER, { n: 2 })
      const hasVocal = told().missing.length === 0 && !unsung
      files = []
      songs[name] = hasVocal ? { check: { time: 'v1', input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } } : { check: null }
      return blank(name, songs[name])
    },
  }
}

/** A meek with these songs. It writes down what it is asked, and answers a measurement when the test says so. */
export function fakeMeek(songs: Record<string, Partial<Song>>) {
  const calls: string[] = []
  const later: Record<'reference' | 'check', Deferred<Song> | undefined> = { reference: undefined, check: undefined }
  const server = {
    ...fakeTray(calls, songs),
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
  const opened = shallowRef<Opened>({ kind: 'failed' })
  const finish = vi.fn((anyway: boolean) => ({ done: `finish  ${anyway ? 'anyway' : 'done'}` }))
  const finishAway = vi.fn(async ({ name: made }: Song, _isAnyway: boolean) => `finish  ${made} is finished, and in your songs`)
  const form: Form = { adding, opened, selected: session.selected, finishing: { finish, finishAway } }
  const cover: Command = { verb: 'finish', takes: 'anyway', alone: '', about: '', run: (value) => finishNew(form, value === 'anyway') }
  const line = createLine([song, cover, ...addingCommands({ view: session.view, adding }), ...coverCommands({ adding, view: session.view, layouts: { isNarrow: ref(false) } })])
  const takes = createTakes(computed(() => (session.view.value.kind === 'song' ? session.view.value.song : null)))
  const page = mounted(AddPane, { adding, care: { bin: ref({ deleted: [], folder: '' }) }, takes, line, isFree: false, isTouched: true })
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
  return { ...page, form, adding, session, opened, finish, finishAway, line, act, press, listen, escape }
}
