import { type Ref, computed, ref, watch } from 'vue'
import { Refused, type Role, type api as realApi } from './api'
import { songThere } from './format'
import type { Command } from './line'
import { createForm, swapping } from './making'
import type { NewSongPhase, Slot } from './parts/NewSong.vue'
import { type CheckPhase, busy, type createSession, wrongWith } from './session'
import { createTray, fileFor } from './tray'
import type { Doubt, Song, Source } from './types'

/** What can be open in the song's place. The finished song has it too: it comes of what was added. */
export type Adding = 'songs' | 'new' | 'vocal' | 'finished'
/** How a new song or a vocal came out, for whoever was looking elsewhere. `new` is where a song that is there gets other files, and `form` is for a new one. With `isThere`, the song is there and only its files are wrong. */
export type End = { pane: 'new' | 'form' | 'vocal'; name: string; wrong?: string | undefined; isThere?: boolean }
/** A line about what meek is at, or what came of it. */
export type News = End & { text: string; isBusy?: boolean }

/** What puts wrong files right: what the button says, and the command it is. */
export const WAYS: Record<Doubt['kind'], { text: string; does: (song: string) => [verb: string, value?: string] }> = {
  swapped: { text: 'swap', does: () => ['swap'] },
  strangers: { text: 'pick another off-vocal', does: (song) => ['new', `song ${song}`] },
  twins: { text: 'pick the right one', does: (song) => ['new', `song ${song}`] },
  mixed: { text: 'pick another vocal', does: () => ['vocal'] },
  nowhere: { text: 'pick another vocal', does: () => ['vocal'] },
}

type Session = Pick<ReturnType<typeof createSession>, 'songs' | 'selected' | 'view' | 'checks' | 'refreshList' | 'apply' | 'retell' | 'runCheck'>
export type Given = {
  api: Pick<typeof realApi, 'upload' | 'reference' | 'anyway'> & Parameters<typeof createTray>[0]['api']
  session: Session
  goTo: (song: string) => void
  /** The hosted demo has no server to add anything to. */
  demo?: string | undefined
}

const SLOTS = ['full', 'inst', 'stem'] as const
const isSlot = (role: Role | undefined): role is Slot => SLOTS.some((slot) => slot === role)
/** A command has wide letters and spaces tidied. A song there is must keep the name it has. */
const tidy = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim()

/** Why it didn't work, and which of a new song's files that is about. */
function failure(e: unknown, at: Slot | undefined): Extract<NewSongPhase, { kind: 'failed' }> {
  const refused = e instanceof Refused ? e : undefined
  const file = isSlot(refused?.file) ? refused.file : at
  if (refused?.damaged) return { kind: 'failed', message: wrongWith(refused.damaged), file }
  return { kind: 'failed', message: e instanceof Error ? e.message : String(e), file }
}

/** Reads a new song's files one after another, and then listens to them. A song whose files are wrong is there all the same, for you to put right. */
function createNewSong(api: Given['api'], made: (song: Song) => Promise<void>, failed: (name: string, why: string) => void) {
  const phase = ref<NewSongPhase>({ kind: 'idle' })
  /** The new song that is being read. */
  const reading = ref('')
  /** Its parts as they were typed. */
  let parts = ''

  function fail(to: string, e: unknown, at?: Slot) {
    const why = failure(e, at)
    phase.value = why
    failed(to, why.message)
  }

  async function hear(to: string, sent: readonly (readonly [Slot, File])[], how: { sent?: readonly Slot[]; swap?: boolean }) {
    let at: Slot | undefined
    reading.value = to
    try {
      for (const [slot, file] of sent) {
        at = slot
        phase.value = { kind: 'uploading', file: slot }
        await api.upload(to, slot, file)
      }
      at = undefined
      phase.value = { kind: 'measuring' }
      const song = await api.reference(to, { sections: parts, ...how })
      phase.value = song.wrong ? { kind: 'wrong', wrong: song.wrong } : { kind: 'idle' }
      await made(song)
    } catch (e) {
      fail(to, e, at)
    }
  }

  /** With `keeps`, the files you didn't pick are those the song has. */
  async function listen(to: string, files: Record<Slot, File | null>, sections: string, keeps = false) {
    if (busy(phase.value)) return
    parts = sections
    const sent = SLOTS.flatMap((slot) => (files[slot] ? [[slot, files[slot]] as const] : []))
    await hear(to, sent, keeps ? { sent: sent.map(([slot]) => slot) } : {})
  }
  /** The song has both files already, so nothing is sent again. */
  async function turnRound(to: string) {
    if (busy(phase.value)) return
    if (to !== reading.value) parts = ''
    await hear(to, [], { swap: true })
  }
  return { phase, reading, listen, turnRound, fail }
}

/** Each song's vocal: the file that waits to be checked, what you say it is, and the check. */
function createVocals({ selected, view, checks, runCheck }: Session, ended: (name: string, how: CheckPhase | undefined) => void) {
  const held = ref<Record<string, File | undefined>>({})
  const said = ref<Record<string, Source | undefined>>({})
  const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
  const open = computed(() => selected.value ?? '')
  const vocal = computed<CheckPhase>(() => checks.value[open.value] ?? { kind: 'idle' })
  const file = computed(() => held.value[open.value])
  const source = computed<Source>({ get: () => said.value[open.value] ?? song.value?.check?.source ?? 'vocal', set: (to) => (said.value[open.value] = to) })

  /** A file to check once you say so. */
  function hold(next: File) {
    const to = song.value?.name
    if (to === undefined || busy(vocal.value)) return
    held.value[to] = next
    checks.value[to] = { kind: 'idle' }
  }

  async function start() {
    const [to, next] = [song.value?.name, file.value]
    if (to === undefined || next === undefined || busy(vocal.value)) return
    await runCheck(to, next, source.value)
    if (checks.value[to]?.kind === 'done') held.value[to] = undefined
    ended(to, checks.value[to])
  }
  return { song, vocal, file, source, hold, start }
}

/** What an end says, after the name of what it is about. */
function told({ pane, name, wrong }: End): string {
  const what = pane === 'vocal' ? `your vocal for ${name}` : name
  if (wrong !== undefined) return `${what}: ${wrong}`
  return pane === 'vocal' ? `${what} is checked` : `${name} is ready`
}

/** What meek is at and what came of it, wherever you are. An end is said until you have seen it. */
function createNews({ selected, checks }: Session, { shown, isForm }: Pick<Place, 'shown' | 'isForm'>, newSong: Pick<ReturnType<typeof createNewSong>, 'phase' | 'reading'>) {
  const ends = ref<End[]>([])
  /** Whether it is on the screen, so that there is no need to say it. */
  function isSeen({ pane, name, wrong, isThere }: End): boolean {
    if (shown.value === 'new') return wrong !== undefined && pane === (isForm.value ? 'form' : 'new')
    const isOnSong = selected.value === name && shown.value !== 'songs'
    // The song says itself what is wrong with its files.
    return isOnSong && (wrong === undefined || isThere === true || shown.value === pane)
  }
  watch([selected, shown, isForm, ends], () => {
    const left = ends.value.filter((end) => !isSeen(end))
    if (left.length < ends.value.length) ends.value = left
  })
  const news = computed<News[]>(() => {
    const working: News[] = Object.entries(checks.value)
      .filter(([name, how]) => busy(how) && !(shown.value === 'vocal' && selected.value === name))
      .map(([name]) => ({ pane: 'vocal', name, text: `listening to your vocal for ${name}`, isBusy: true }))
    const name = newSong.reading.value
    if (busy(newSong.phase.value) && (shown.value !== 'new' || isForm.value)) working.push({ pane: 'new', name, text: `listening to ${name}`, isBusy: true })
    return [...working, ...ends.value.map((end) => ({ ...end, text: told(end) }))]
  })
  const tell = (end: End) => (ends.value = [...ends.value.filter((one) => one.pane !== end.pane || one.name !== end.name), end])
  return { news, tell }
}

/** What of the pane a new song needs. */
export type Place = { opened: Ref<Adding | null>; shown: Readonly<Ref<Adding | null>>; isForm: Readonly<Ref<boolean>>; name: Ref<string>; added: Ref<number> }
type NewSong = ReturnType<typeof createNewSong>

/** One press puts the two files of a song right, or goes on with them. */
function createMending({ api, session: { view }, demo }: Given, { shown, isForm }: Place, { phase, reading, turnRound, fail }: NewSong, made: (song: Song, isSame: boolean) => Promise<void>) {
  /** The song whose files are wrong: the one in the form, or else the open one. */
  const doubted = computed<{ name: string; wrong: Doubt } | null>(() => {
    if (shown.value === 'new' && !isForm.value) return phase.value.kind === 'wrong' ? { name: reading.value, wrong: phase.value.wrong } : null
    const song = view.value.kind === 'song' ? view.value.song : null
    return song?.wrong ? { name: song.name, wrong: song.wrong } : null
  })
  /** The song whose files are the wrong way round, also if somebody goes on with them. */
  const swapped = computed(() => {
    if (doubted.value?.wrong.kind === 'swapped') return doubted.value.name
    return shown.value !== 'new' && view.value.kind === 'song' && view.value.song.swapped === true ? view.value.song.name : undefined
  })
  /** Whether a song's vocal is there. */
  const hasVocal = (name: string) => view.value.kind === 'song' && view.value.song.name === name && view.value.song.check !== null
  /** Why nothing can be swapped now. */
  const noSwap = computed(() => {
    if (demo !== undefined) return demo
    if (busy(phase.value)) return `wait until meek has listened to ${reading.value}`
    return swapped.value === undefined ? 'only when the original and the off-vocal are the wrong way round' : undefined
  })
  async function swap() {
    const to = swapped.value
    if (to === undefined) return null
    const had = hasVocal(to)
    await turnRound(to)
    if (phase.value.kind === 'wrong') return `swap  ${phase.value.wrong.why}`
    if (phase.value.kind !== 'idle') return 'swap: not done'
    // The file of the vocal may have moved since, and then meek couldn't listen to it once more.
    const isLost = had && view.value.kind === 'song' && view.value.song.name === to && !hasVocal(to)
    return `swap  the files of ${to} are the right way round now${isLost ? '. drop your vocal again' : ''}`
  }
  async function goOn() {
    const to = doubted.value?.name
    if (to === undefined || busy(phase.value)) return
    reading.value = to
    try {
      const song = await api.anyway(to)
      phase.value = { kind: 'idle' }
      await made(song, true)
    } catch (e) {
      fail(to, e)
    }
  }
  return { noSwap, swap, goOn }
}

/** A new song, from its files to its place on the page. */
function createSongs(given: Given, place: Place) {
  const { session, goTo } = given
  const { selected, refreshList, apply, retell } = session
  const { opened, shown, isForm, name, added } = place

  /** The song is there. With `isSame` it only says something else about itself, and nothing starts anew. */
  async function made(song: Song, isSame = false) {
    const { name: to, wrong } = song
    if (selected.value === to) (isSame ? retell : apply)(song)
    await refreshList()
    // Whoever has gone elsewhere meanwhile, or on to the next song, stays there. All are told.
    const isHere = isInForm(to)
    if (isHere && !wrong) return goOnWith(song)
    tell({ pane: 'new', name: to, wrong: wrong?.why, isThere: true })
    // With wrong files the form stays as it is. It is the open song all the same: a vocal that is dropped now belongs to it.
    if (isHere) show(to)
  }
  const isInForm = (to: string) => shown.value === 'new' && !isForm.value && songThere([to], name.value) !== undefined
  const show = (to: string) => void (selected.value !== to && goTo(to))
  /** Its vocal comes next, if it has none. */
  function goOnWith(song: Song) {
    added.value += 1
    name.value = ''
    opened.value = song.check ? null : 'vocal'
    show(song.name)
  }
  const newSong = createNewSong(given.api, made, (to, wrong) => tell({ pane: 'new', name: to, wrong }))
  const { news, tell } = createNews(session, place, newSong)
  return { ...newSong, ...createMending(given, place, newSong, made), news, tell }
}

/** What is open, and where a cross leads from there. */
function createWay({ opened, shown, opens, note }: Pick<Place, 'opened' | 'shown'> & { opens: Ref<number>; note: Ref<string> }) {
  /** Whether the finished song was there before. */
  let isBack = false
  function open(what: Adding) {
    note.value = ''
    isBack = what !== 'finished' && (isBack || shown.value === 'finished')
    opened.value = what
    opens.value += 1
  }
  /** Out of all of it, to the blocks. */
  function close() {
    note.value = ''
    opened.value = null
    isBack = false
  }
  /** What a cross does: back to the finished song, if you came from there. */
  function goBack() {
    const isThere = isBack
    close()
    if (isThere) opened.value = 'finished'
  }
  return { open, close, goBack, forget: () => void (isBack = false) }
}

/** Adding a song and a vocal: what is open, and where meek is with each. */
export function createAdding({ api, session, goTo, demo }: Given) {
  const { songs, selected, view, refreshList } = session
  const opened = ref<Adding | null>(null)
  /** Counts the times something was opened, for the focus to follow. */
  const opens = ref(0)
  /** The song that gets other files. */
  const name = ref('')
  /** Whether it is about a song that is there. A new one has a form of its own. */
  const isAgain = ref(false)
  /** Counts the songs that were added, so that the next one starts empty. */
  const added = ref(0)
  /** What is wrong with a file that was dropped and can't be used. */
  const note = ref('')
  // It may have been damaged since the list came, and only the list says so.
  watch(
    () => view.value.kind,
    (kind) => kind === 'failed' && void refreshList().catch(() => undefined),
  )

  /** With no song there is, a new one is all there is to do. */
  const shown = computed<Adding | null>(() => {
    const { kind } = view.value
    if (opened.value === 'vocal' && kind !== 'song' && kind !== 'loading') return null
    return opened.value ?? (kind === 'empty' && demo === undefined ? 'new' : null)
  })
  const way = createWay({ opened, shown, opens, note })
  const isForm = computed(() => shown.value === 'new' && !isAgain.value)
  const damaged = computed(() => songs.value.filter((one) => one.damaged))

  const all = { api, session, goTo, demo }
  const place = { opened, shown, isForm, name, added }
  const { news, tell, ...newSong } = createSongs(all, place)
  const tray = createTray({ api, songs })
  const { checkNew, ...form } = createForm(all, place, { tray, tell })
  watch(selected, (to) => {
    note.value = ''
    way.forget()
    // The form says what is wrong with the files of the song that has just come.
    const isInForm = opened.value === 'new' && newSong.phase.value.kind === 'wrong' && newSong.reading.value === to
    if (opened.value !== 'vocal' && !isInForm && !form.isMaking.value) opened.value = null
  })
  const vocals = createVocals(session, (to, how) => {
    if (how?.kind === 'failed') tell({ pane: 'vocal', name: to, wrong: how.message })
    if (how?.kind !== 'done') return
    // Its blocks are what there is to see now.
    if (selected.value === to && opened.value === 'vocal') opened.value = null
    tell({ pane: 'vocal', name: to })
  })

  /** `as` is the name of a new song, or of one that gets other files. With nothing in it, it is a new one, and without it everything stays as it is. */
  function called(as: string) {
    const names = songs.value.map((one) => one.name)
    const there = names.find((one) => tidy(one) === tidy(as)) ?? songThere(names, as)
    isAgain.value = there !== undefined
    if (there === undefined && as !== '') tray.call(as)
    // While one is being read, it stays.
    if (there !== undefined && !busy(newSong.phase.value)) name.value = there
  }
  function open(what: Adding, as?: string) {
    if (as !== undefined) called(as)
    // Another window or a terminal may have been at them since.
    if (what === 'songs') void refreshList().catch(() => undefined)
    way.open(what)
  }
  return { demo, songs, selected, view, shown, isForm, tray, ...form, checkNew: () => checkNew(vocals), name, added, opens, note, damaged, news, open, close: way.close, goBack: way.goBack, ...newSong, ...swapping(tray, { isForm, demo }, newSong), ...vocals }
}

export type AddingState = ReturnType<typeof createAdding>

/** What the last line can do about adding. What it can do with the files of a new song is in covering.ts. */
export function addingCommands({ view, adding }: { view: Session['view']; adding: Pick<AddingState, 'demo' | 'open' | 'noSwap' | 'swap' | 'isForm' | 'tray'> }): Command[] {
  const { demo, open, noSwap, swap, isForm } = adding
  const needsSong = () => {
    if (demo !== undefined || isForm.value || view.value.kind === 'song') return demo
    return view.value.kind === 'loading' ? 'wait for the song to load' : 'open a song, or add one with new song'
  }
  return [
    { verb: 'songs', about: 'the songs there are, and a new one', run: () => open('songs') },
    {
      verb: 'new',
      takes: 'song <name>',
      about: 'add a song: its files, in any order',
      run(value) {
        const said = /^song(?: (.*))?$/i.exec(value)
        if (!said) return 'song <name>'
        open('new', said[1] ?? '')
      },
    },
    { verb: 'swap', about: 'the original and the off-vocal the other way round', needs: () => noSwap.value, run: () => ({ done: swap(), meanwhile: 'swap  listening to it', isNews: true }) },
    { verb: 'vocal', takes: '<file>', alone: 'drop or pick your vocal', about: 'a file to drop or pick', needs: needsSong, run: (value) => (isForm.value ? fileFor(adding.tray, 'vocal', value) : open('vocal')) },
  ]
}
