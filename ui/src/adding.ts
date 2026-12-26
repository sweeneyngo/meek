import { type Ref, computed, ref, watch } from 'vue'
import { Refused, type Role, type api as realApi } from './api'
import { songThere } from './format'
import type { Command } from './line'
import type { NewSongPhase, Slot } from './parts/NewSong.vue'
import { type CheckPhase, busy, type createSession, wrongWith } from './session'
import type { Song, Source } from './types'

/** What can be open in the song's place. The finished song has it too: it comes of what was added. */
export type Adding = 'songs' | 'new' | 'vocal' | 'finished'
/** How a new song or a vocal came out, for whoever was looking elsewhere. */
type End = { pane: 'new' | 'vocal'; name: string; wrong?: string | undefined }
/** A line about what meek is at, or what came of it. */
export type News = End & { text: string; isBusy?: boolean }

type Session = Pick<ReturnType<typeof createSession>, 'songs' | 'selected' | 'view' | 'checks' | 'refreshList' | 'apply' | 'runCheck'>
type Given = {
  api: Pick<typeof realApi, 'upload' | 'reference'>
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

/** Reads a new song's files one after another, and then listens to them. */
function createNewSong(api: Given['api'], made: (song: Song) => Promise<void>, failed: (name: string, why: string) => void) {
  const phase = ref<NewSongPhase>({ kind: 'idle' })
  /** The new song that is being read. */
  const reading = ref('')

  async function listen(to: string, files: Record<'full' | 'inst', File> & { stem: File | null }, sections: string) {
    if (busy(phase.value)) return
    let at: Slot | undefined
    reading.value = to
    try {
      for (const slot of SLOTS) {
        const file = files[slot]
        if (!file) continue
        at = slot
        phase.value = { kind: 'uploading', file: slot }
        await api.upload(to, slot, file)
      }
      at = undefined
      phase.value = { kind: 'measuring' }
      const song = await api.reference(to, sections)
      phase.value = { kind: 'idle' }
      await made(song)
    } catch (e) {
      const why = failure(e, at)
      phase.value = why
      failed(to, why.message)
    }
  }
  return { phase, reading, listen }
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
  const what = pane === 'new' ? name : `your vocal for ${name}`
  if (wrong !== undefined) return `${what}: ${wrong}`
  return pane === 'new' ? `${name} is ready` : `${what} is checked`
}

/** What meek is at and what came of it, wherever you are. An end is said until you have seen it. */
function createNews({ selected, checks }: Session, shown: Ref<Adding | null>, newSong: Pick<ReturnType<typeof createNewSong>, 'phase' | 'reading'>) {
  const ends = ref<End[]>([])
  /** Whether it is on the screen, so that there is no need to say it. */
  function isSeen({ pane, name, wrong }: End): boolean {
    if (wrong === undefined) return selected.value === name && shown.value !== 'songs' && shown.value !== 'new'
    return shown.value === pane && (pane === 'new' || selected.value === name)
  }
  watch([selected, shown, ends], () => {
    const left = ends.value.filter((end) => !isSeen(end))
    if (left.length < ends.value.length) ends.value = left
  })
  const news = computed<News[]>(() => {
    const working: News[] = Object.entries(checks.value)
      .filter(([name, how]) => busy(how) && !(shown.value === 'vocal' && selected.value === name))
      .map(([name]) => ({ pane: 'vocal', name, text: `listening to your vocal for ${name}`, isBusy: true }))
    const name = newSong.reading.value
    if (busy(newSong.phase.value) && shown.value !== 'new') working.push({ pane: 'new', name, text: `listening to ${name}`, isBusy: true })
    return [...working, ...ends.value.map((end) => ({ ...end, text: told(end) }))]
  })
  const tell = (end: End) => (ends.value = [...ends.value.filter((one) => one.pane !== end.pane || one.name !== end.name), end])
  return { news, tell }
}

/** Adding a song and a vocal: what is open, and where meek is with each. */
export function createAdding({ api, session, goTo, demo }: Given) {
  const { songs, selected, view, refreshList, apply } = session
  const opened = ref<Adding | null>(null)
  /** Counts the times something was opened, for the focus to follow. */
  const opens = ref(0)
  /** What a new song is called in its form. */
  const name = ref('')
  /** Counts the songs that were added, so that the next one starts empty. */
  const added = ref(0)
  /** What is wrong with a file that was dropped and can't be used. */
  const note = ref('')
  watch(selected, () => {
    note.value = ''
    if (opened.value !== 'vocal') opened.value = null
  })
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
  const damaged = computed(() => songs.value.filter((one) => one.damaged))

  async function made(song: Song) {
    await refreshList()
    added.value += 1
    name.value = ''
    // Whoever has gone elsewhere meanwhile stays there, and is told.
    if (shown.value !== 'new') {
      tell({ pane: 'new', name: song.name })
      return
    }
    opened.value = 'vocal'
    if (selected.value === song.name) apply(song)
    else goTo(song.name)
  }
  const newSong = createNewSong(api, made, (to, wrong) => tell({ pane: 'new', name: to, wrong }))
  const { news, tell } = createNews(session, shown, newSong)
  const vocals = createVocals(session, (to, how) => {
    if (how?.kind === 'failed') tell({ pane: 'vocal', name: to, wrong: how.message })
    if (how?.kind !== 'done') return
    // Its blocks are what there is to see now.
    if (selected.value === to && opened.value === 'vocal') opened.value = null
    tell({ pane: 'vocal', name: to })
  })

  function open(what: Adding, as = '') {
    // Without a name, and while one is being read, the form stays as it is.
    if (as !== '' && !busy(newSong.phase.value)) {
      const names = songs.value.map((one) => one.name)
      name.value = names.find((one) => tidy(one) === tidy(as)) ?? songThere(names, as) ?? as
    }
    // Another window or a terminal may have been at them since.
    if (what === 'songs') void refreshList().catch(() => undefined)
    note.value = ''
    opened.value = what
    opens.value += 1
  }
  function close() {
    note.value = ''
    opened.value = null
  }

  return { demo, songs, selected, view, shown, name, added, opens, note, damaged, news, open, close, ...newSong, ...vocals }
}

export type AddingState = ReturnType<typeof createAdding>

/** What the last line can do about adding. */
export function addingCommands({ view, adding }: { view: Session['view']; adding: Pick<AddingState, 'demo' | 'open'> }): Command[] {
  const { demo, open } = adding
  const needsSong = () => {
    if (demo !== undefined || view.value.kind === 'song') return demo
    return view.value.kind === 'loading' ? 'wait for the song to load' : 'open a song, or add one with new song'
  }
  return [
    { verb: 'songs', about: 'the songs there are, and a new one', run: () => open('songs') },
    {
      verb: 'new',
      takes: 'song <name>',
      about: 'add a song',
      needs: () => demo,
      run(value) {
        const said = /^song(?: (.*))?$/i.exec(value)
        if (!said) return 'song <name>'
        open('new', said[1])
      },
    },
    { verb: 'vocal', takes: '<file>', alone: 'drop or pick your vocal', about: 'a file to drop or pick', needs: needsSong, run: () => open('vocal') },
  ]
}
