import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import AddPane from './AddPane.vue'
import paneText from './AddPane.vue?raw'
import { addingCommands, createAdding } from './adding'
import { Refused, type Role } from './api'
import { draws, mounted } from './fake-dom'
import { page as drawnPage } from './fake-page'
import { type Deferred, deferred, report, song as blank, tick } from './fixtures'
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
const heard: Record<string, (e: object) => void> = {}

beforeAll(() => {
  draws([AddPane, paneText], [Pane, frameText], [NewSong, newSongText], [SongList, listText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText], [TakesPane, takesText], [Rows, rowsText])
  vi.stubGlobal('window', { addEventListener: (name: string, hears: (e: object) => void, first?: boolean) => (heard[first ? `${name} first` : name] = hears), removeEventListener: () => {} })
})
afterAll(() => void vi.unstubAllGlobals())

const file = (name: string) => new File(['x'], name)
/** Something from outside, dragged over the page or dropped on it. */
async function drag(name: 'dragover' | 'drop', ...files: File[]) {
  const prevented = vi.fn()
  const e = { dataTransfer: { types: ['Files'], files }, defaultPrevented: false, preventDefault: prevented }
  heard[`${name} first`]?.(e)
  heard[name]?.(e)
  await tick()
  return prevented.mock.calls.length > 0
}

/** A meek with these songs. It writes down what it is asked, and answers a measurement when the test says so. */
function fakeMeek(songs: Record<string, Partial<Song>>) {
  const calls: string[] = []
  const later: Record<'reference' | 'check', Deferred<Song> | undefined> = { reference: undefined, check: undefined }
  const summary = ([name, { damaged, wrong }]: [string, Partial<Song>]): SongSummary => ({ name, wrong: wrong ?? null, phrases: 0, checked: null, level: null, fixes: null, damaged: damaged ?? null })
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

/** The pane on a page with that meek, with a song open or none. */
async function paneOn({ server }: ReturnType<typeof fakeMeek>, first: string | null = null) {
  const session = createSession(server, { load: () => {} })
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
  const escape = async () => {
    heard['keydown']?.({ key: 'Escape', defaultPrevented: false })
    await tick()
  }
  return { ...page, adding, session, line, act, press, listen, escape }
}

it('a song is added and a vocal checked without leaving the page, and what is refused is said on its own row', async () => {
  const songs: Record<string, Partial<Song>> = {}
  const meek = fakeMeek(songs)
  const page = await paneOn(meek)

  // With no song there is, a new one is what there is to do. Two files beside the rows are told where to go.
  expect([await drag('dragover', file('a.wav')), await drag('drop', file('night-train.wav'), file('off.wav'))]).toEqual([true, true])
  expect(page.text()).toContain('Drop each on its own row.')
  await page.type(1, '0:00 intro')
  await page.listen('night-train.wav', 'off.wav')
  meek.later.reference?.reject(new Refused("The off-vocal can't be read.", { file: 'inst' }))
  await tick()
  expect(page.saidIn("The off-vocal can't be read.")).toEqual([false, true, false])

  await page.fire(page.places()[1], 'onDrop', { dataTransfer: { files: [file('off-2.wav')] } })
  expect(page.saidIn("The off-vocal can't be read.")).toEqual([false, false, false])
  await page.listen()
  expect(page.text()).toContain('listening to it')
  // Nothing starts it a second time, not the form and not a call that gets past it.
  await page.listen()
  void page.adding.listen('night-train', { full: file('a.wav'), inst: file('b.wav'), stem: null }, '')
  await tick()
  const measured = ['upload full', 'upload inst', 'reference night-train 0:00 intro']
  expect(meek.calls.splice(0)).toEqual([...measured, ...measured])

  await meek.done('reference', 'night-train', { check: null, unheard: { short: 'unsure', full: 'meek can not hear it in these files.' } })
  expect(page.adding.songs.value.map(({ name }) => name)).toEqual(['night-train'])
  expect(page.text()).toContain('Your vocal for night-train')
  // What the files keep from meek is said as soon as they are measured, where they were added.
  expect(page.text()).toContain('meek can not hear it in these files.')
  await page.press('add it again')
  expect([page.adding.shown.value, page.adding.name.value]).toEqual(['new', 'night-train'])
  await page.act('vocal')
  expect(page.text()).not.toContain('Your blocks start again from this one.')

  // Beside the part it is held, so that you can say first that it is your whole mix.
  expect(await drag('drop', file('take-02.wav'))).toBe(true)
  expect(page.text()).toContain('take-02.wav for night-train')
  expect([meek.calls, page.line.said.value.text]).toEqual([[], 'vocal take-02.wav'])
  await page.press('my whole mix')
  await page.press('listen to it')
  expect(meek.calls).toEqual(['upload yours', 'check night-train mix'])
  await meek.done('check', 'night-train')
  expect([page.adding.shown.value, page.text()]).toEqual([null, ''])
})

it('wrong files are named where they were added, and one press puts them right or goes on', async () => {
  const swapped = { kind: 'swapped', why: 'the voice is in the off-vocal', hint: 'the original has the singer' } as const
  const strangers = { kind: 'strangers', why: 'not the music of this original', hint: 'the original stays' } as const
  const songs: Record<string, Partial<Song>> = { one: {} }
  const meek = fakeMeek(songs)
  const page = await paneOn(meek, 'one')
  await page.act('new', 'song two')
  await page.type(1, '0:00 intro')
  await page.listen('off.wav', 'song.wav')
  meek.calls.length = 0
  await meek.done('reference', 'two', { check: null, wrong: swapped })
  // On its own row, with the files still there. The song that was open is still the open one.
  expect(page.saidIn(swapped.why)).toEqual([false, true, false])
  expect([page.saidIn('off.wav')[0], page.session.selected.value, page.text().includes('listen to it')]).toEqual([true, 'one', false])
  await page.press('swap')
  await meek.done('reference', 'two', { check: null })
  // Nothing is sent again, and your vocal is next.
  expect(meek.calls.splice(0)).toEqual(['reference two 0:00 intro swapped'])
  expect([page.session.selected.value, page.adding.shown.value, page.line.said.value.text]).toEqual(['two', 'vocal', 'swap  the files of two are the right way round now'])

  // Whoever has gone elsewhere is told, and the song itself says what is wrong and what to do.
  await page.act('new', 'song three')
  await page.listen('a.wav', 'b.wav')
  await page.escape()
  meek.calls.length = 0
  await meek.done('reference', 'three', { check: null, wrong: strangers })
  expect(page.text()).toBe('! three: not the music of this original see it')
  await page.press('see it')
  expect(page.text()).toBe('! not the music of this original the original stays pick another off-vocal go on anyway')
  await page.act('swap')
  expect(page.line.said.value).toMatchObject({ isWrong: true })
  // The original stays, also tomorrow, when the form has forgotten both.
  await page.act('new', 'song four')
  await page.press('listen to it')
  await page.fire(page.tagged('form')[0], 'onSubmit')
  expect(page.saidIn('first.')).toEqual([true, true, false])
  await page.act('new', 'song three')
  expect([page.saidIn('the one there is')[0], page.saidIn('from the same release')[1]]).toEqual([true, true])
  await page.pick(1, 'right.wav')
  await page.listen()
  expect(meek.calls.splice(0)).toEqual(['upload inst', 'reference three  with only inst'])
  await meek.done('reference', 'three', { check: null, wrong: strangers })
  await page.press('go on anyway')
  await tick()
  expect([meek.calls, page.adding.shown.value, page.text().includes(strangers.why)]).toEqual([['anyway three'], 'vocal', false])

  // A vocal says it at its check, until you have finished a song with it.
  const mixed = { time: 'v1', input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1, wrong: { kind: 'mixed', why: 'the music is in your vocal' } } as const
  await page.escape()
  songs['four'] = { check: mixed }
  await page.act('song', 'four')
  expect(page.text()).toBe('! the music is in your vocal drop another vocal')
  songs['five'] = { check: mixed, finished: { id: 'x', seconds: 1, file: '', loud: '', live: '', chain: { steps: [], sends: [], fader: { id: 5, on: true, lock: false, kind: 'fader', set: { level: 0, moves: [] } } }, says: [] } }
  await page.act('song', 'five')
  expect(page.text()).toBe('')
})

it('what meek is at and how it came out are said wherever you have gone, and take you nowhere', async () => {
  const last = (source: Source) => ({ check: { time: 'v0', input: 'x.wav', source, lag_ms: 0, corr: 1 } })
  const songs: Record<string, Partial<Song>> = { one: last('vocal'), two: { check: null }, old: last('mix') }
  const meek = fakeMeek(songs)
  const page = await paneOn(meek, 'one')

  await drag('drop', file('take.wav'))
  expect(page.text()).toContain('Your blocks start again from this one.')
  await page.press('my whole mix')
  await page.press('listen to it')
  await page.escape()
  expect(page.text()).toBe('listening to your vocal for one see it')
  await drag('drop', file('other.wav'))
  expect(page.text()).toContain('meek is still listening to take.wav.')
  // On the place itself the part takes the drop and keeps quiet, so the page has to speak up.
  await page.escape()
  await page.act('vocal')
  expect(page.text()).not.toContain('still listening')
  heard['drop first']?.({ dataTransfer: { types: ['Files'] } })
  await tick()
  expect(page.text()).toContain('meek is still listening to take.wav.')
  expect(meek.calls.splice(0)).toEqual(['upload yours', 'check one mix'])

  // What was said about one song is not said about the next, which starts on what its own last check was.
  await page.act('song', 'two')
  expect([page.adding.source.value, page.text().includes('listening to your vocal for one')]).toEqual(['vocal', true])
  await page.act('song', 'old')
  expect(page.adding.source.value).toBe('mix')

  await page.act('new', 'song three')
  await page.listen('a.wav', 'b.wav')
  await page.act('song', 'two')
  // Another song closes the form, which keeps its files, also when it is opened again without a name.
  expect([page.adding.shown.value, page.text().includes('listening to three')]).toEqual([null, true])
  await page.act('new', 'song')
  expect([page.saidIn('a.wav')[0], page.saidIn('b.wav')[1]]).toEqual([true, true])
  await page.escape()

  meek.later.check?.reject(new Error('no voice'))
  await tick()
  await meek.done('reference', 'three')
  expect(page.text()).toBe('! your vocal for one: no voice see it three is ready see it')
  expect(page.session.selected.value).toBe('two')
  await page.press('see it')
  expect([page.session.selected.value, page.adding.shown.value, page.adding.source.value]).toEqual(['one', 'vocal', 'mix'])
  expect(page.saidIn('no voice')).toEqual([true])
  await page.escape()
  expect(page.text()).toBe('three is ready see it')
})

it('one more take of your vocal is listened to at once, unless that would lose what you have set', async () => {
  const last = (source: Source) => ({ check: { time: 'v0', input: 'x.wav', source, lag_ms: 0, corr: 1 } })
  const meek = fakeMeek({ one: last('vocal'), old: last('mix') })
  const page = await paneOn(meek, 'one')
  await drag('drop', file('take-02.wav'))
  expect([meek.calls, page.text().includes('listen to it')], 'a block is yours').toEqual([[], true])
  // The place for a vocal is where you say what it is, so there it waits too.
  page.props['isFree'] = true
  await drag('drop', file('take-02.wav'))
  expect(meek.calls).toEqual([])
  await page.escape()
  await drag('drop', file('take-03.wav'))
  expect([meek.calls.splice(0), page.text().includes('listening to it'), page.line.said.value.text]).toEqual([['upload yours', 'check one vocal'], true, 'vocal take-03.wav'])
  await meek.done('check', 'one', last('vocal'))
  expect(page.adding.shown.value).toBeNull()
  await page.act('song', 'old')
  await drag('drop', file('take.wav'))
  expect(meek.calls, 'the last one was a whole mix').toEqual([])
})

it('a damaged song and a damaged check each say what to do, and doing it puts them right', async () => {
  const songs: Record<string, Partial<Song>> = { kite: {}, moth: { check: null, damaged: { what: 'check', why: '' } } }
  const meek = fakeMeek(songs)
  const page = await paneOn(meek, 'moth')
  // Damaged since the list came: opening it asks for the list again.
  songs['kite'] = { damaged: { what: 'song', why: '' } }
  await page.act('song', 'kite')
  await tick()
  expect(page.text()).toBe('add it again')

  await drag('drop', file('take.wav'))
  expect(page.text()).toContain('You already have kite. This replaces it.')
  expect(page.text()).toContain('Drop it on its own row.')
  await page.escape()
  await page.press('add it again')
  await page.pick(0, 'a.wav')
  await page.act('new', 'song')
  await tick()
  expect(page.saidIn('a.wav')[0]).toBe(true)
  expect(page.tagged('div').find((one) => String(one.on['class']).startsWith('adding'))?.focus).toHaveBeenCalled()
  // A Mac takes KITE for the same folder.
  await page.act('new', 'song KITE')
  await page.listen('a.wav', 'b.wav')
  expect(meek.calls.splice(0)).toEqual(['upload full', 'upload inst', 'reference kite'])
  // Measured again, it has no last check, and the ones from before are still to be seen.
  await meek.done('reference', 'kite', { check: null, takes: [{ n: 1, time: '2026-12-21T10:00:00Z', report: report() }] })
  expect([page.session.view.value.kind, page.adding.shown.value]).toEqual(['song', 'vocal'])
  expect(page.text()).toContain('take 1')

  await page.act('song', 'moth')
  await page.escape()
  expect(page.text()).toBe('! Its last check is damaged. Drop your vocal or your mix again.')
  await drag('drop', file('take.wav'))
  await page.press('listen to it')
  await meek.done('check', 'moth')
  expect([page.adding.shown.value, page.text()]).toEqual([null, ''])

  // The list of `song` marks it too, and the demo says why it can't add one.
  const { songs: listed, commands } = drawnPage({ kind: 'empty' })
  listed.value = [{ name: 'kite', phrases: 0, checked: null, level: null, fixes: null, damaged: { what: 'song', why: '' } }]
  expect(commands.find(({ verb }) => verb === 'song')?.choices?.()).toEqual([{ name: 'kite', about: 'damaged' }])
  const demo = createLine(addingCommands({ view: page.session.view, adding: createAdding({ api: meek.server, session: page.session, goTo: () => {}, demo: 'read only' }) }))
  demo.act('new', 'song x')
  expect(demo.said.value.text).toBe('new: read only')
  // Its one check can be looked at there, and nothing asks for a file.
  const shown = ref<Song | null>(blank('demo', { report: report({ level: 2 }) }))
  const read = mounted(AddPane, { adding: { ...page.adding, demo: 'read only', shown: ref('vocal'), song: shown }, care: {}, takes: createTakes(shown), line: demo })
  expect(read.text()).toMatch(/^vocal × as dropped, before your blocks take 1 the first, .* 1 off$/)
})
