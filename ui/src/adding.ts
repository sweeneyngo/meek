import { computed, ref, watch } from 'vue'
import { Refused, type Role, type api as realApi } from './api'
import type { Command } from './line'
import type { NewSongPhase, Slot } from './parts/NewSong.vue'
import { type CheckPhase, busy, type createSession, wrongWith } from './session'
import type { Song, Source } from './types'

/** What can be open in the song's place. */
export type Adding = 'songs' | 'new' | 'vocal'

type Given = {
  api: Pick<typeof realApi, 'upload' | 'reference'>
  session: Pick<ReturnType<typeof createSession>, 'songs' | 'selected' | 'view' | 'checks' | 'refreshList' | 'apply' | 'runCheck'>
  goTo: (song: string) => void
  /** The hosted demo has no server to add anything to. */
  demo?: string | undefined
}

const SLOTS = ['full', 'inst', 'stem'] as const
const isSlot = (role: Role | undefined): role is Slot => SLOTS.some((slot) => slot === role)
/** A command has wide letters and spaces tidied. A song there is must keep the name it has. */
const tidy = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim()

/** Why it didn't work, and which of a new song's files that is about. */
function failure(e: unknown, at: Slot | undefined): NewSongPhase {
  const refused = e instanceof Refused ? e : undefined
  const file = isSlot(refused?.file) ? refused.file : at
  if (refused?.damaged) return { kind: 'failed', message: wrongWith(refused.damaged), file }
  return { kind: 'failed', message: e instanceof Error ? e.message : String(e), file }
}

/** Reads a new song's files one after another, and then listens to them. */
function createNewSong(api: Given['api'], made: (song: Song) => Promise<void>) {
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
      phase.value = failure(e, at)
    }
  }
  return { phase, reading, listen }
}

/** Adding a song and a vocal: what is open, and where meek is with each. */
export function createAdding({ api, session, goTo, demo }: Given) {
  const { songs, selected, view, checks, refreshList, apply, runCheck } = session
  const opened = ref<Adding | null>(null)
  /** What a new song is called to start with. */
  const name = ref('')
  /** Counts the songs that were added, so that the next one starts empty. */
  const added = ref(0)
  /** What you say you are dropping, and the file that you did. */
  const said = ref<Source>()
  const dropped = ref<string>()
  watch(selected, () => {
    said.value = dropped.value = undefined
    if (opened.value === 'songs') opened.value = null
  })

  const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
  /** With no song there is, a new one is all there is to do. */
  const shown = computed<Adding | null>(() => {
    const { kind } = view.value
    if (opened.value === 'vocal' && kind !== 'song' && kind !== 'loading') return null
    return opened.value ?? (kind === 'empty' && demo === undefined ? 'new' : null)
  })
  const source = computed<Source>({ get: () => said.value ?? song.value?.check?.source ?? 'vocal', set: (to) => (said.value = to) })
  const vocal = computed<CheckPhase>(() => checks.value[selected.value ?? ''] ?? { kind: 'idle' })
  const damaged = computed(() => songs.value.filter((one) => one.damaged))

  const { phase, reading, listen } = createNewSong(api, async (made) => {
    await refreshList()
    added.value += 1
    name.value = ''
    // Whoever has gone elsewhere meanwhile stays there.
    if (shown.value !== 'new') return
    opened.value = 'vocal'
    if (selected.value === made.name) apply(made)
    else goTo(made.name)
  })

  function open(what: Adding, as?: string) {
    // The one that is being read stays in its form.
    if (as !== undefined && !busy(phase.value)) name.value = songs.value.find((one) => tidy(one.name) === tidy(as))?.name ?? as
    opened.value = what
  }
  const close = () => (opened.value = null)

  async function check(file: File) {
    const to = song.value?.name
    if (to === undefined || busy(vocal.value)) return
    dropped.value = file.name
    await runCheck(to, file, source.value)
    // Its blocks are what there is to see now.
    if (checks.value[to]?.kind === 'done' && selected.value === to && opened.value === 'vocal') close()
  }

  return { demo, songs, selected, view, song, shown, name, phase, reading, added, source, vocal, dropped, damaged, open, close, listen, check }
}

export type AddingState = ReturnType<typeof createAdding>

/** What the last line can do about adding. */
export function addingCommands({ view, adding }: { view: Given['session']['view']; adding: Pick<AddingState, 'demo' | 'open'> }): Command[] {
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
        open('new', said[1] ?? '')
      },
    },
    { verb: 'vocal', takes: '<file>', alone: 'drop or pick your vocal', about: 'a file to drop or pick', needs: needsSong, run: () => open('vocal') },
  ]
}
