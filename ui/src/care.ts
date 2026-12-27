/** What can be done with a song there is: another name, other parts, deleted and brought back. */
import { type Ref, computed, nextTick, ref, watch } from 'vue'
import type { Adding, AddingState } from './adding'
import { Refused, type api as realApi } from './api'
import { SONG_NAME, songThere, stamp } from './format'
import { type Command, listed } from './line'
import { type createSession, busy } from './session'
import type { Sound } from './sound'
import { partsOf } from './timeline'
import type { Song } from './types'

type Given = {
  api: Pick<typeof realApi, 'song' | 'rename' | 'parts' | 'remove' | 'restore'>
  session: Pick<ReturnType<typeof createSession>, 'songs' | 'selected' | 'view' | 'checks' | 'bin' | 'refreshList' | 'open' | 'retell'>
  adding: Pick<AddingState, 'open' | 'phase' | 'reading'> & { shown: Readonly<Ref<Adding | null>> }
  sound: Pick<Sound, 'loop' | 'repeat' | 'retell'>
  /** Tries your vocal on the original's numbers again. */
  listen: (song: Song) => void
  /** A song has another name now, or is gone: the address must not lead to the old one. */
  moved: (from: string, to: string | null) => void
  goTo: (name: string) => void
  /** Whether meek is making the open song. The page asks for its file by the name it has now. */
  isMaking: () => boolean
  /** The hosted demo has no songs to look after. */
  demo?: string | undefined
}

/** A song's parts the way they are typed: `0:00 intro, 0:14.5 verse`. */
export const partsText = ({ sections }: Pick<Song, 'sections'>) => sections.map(([from, , name]) => `${stamp(from)} ${name}`).join(', ')

/** The open song gets another name or other parts, and the page takes them without starting it anew. */
function createEdits(given: Given, keepList: KeepList) {
  const { api, session, sound } = given
  const { selected, view, refreshList } = session

  function retell(song: Song) {
    session.retell(song)
    sound.retell(song)
  }

  async function rename(from: string, to: string) {
    const reopen = keepList()
    await api.rename(from, to)
    await refreshList()
    given.moved(from, to)
    // Whoever has gone to another song meanwhile stays there.
    if (selected.value === from) {
      if (view.value.kind === 'song') {
        const song = await api.song(to)
        if (selected.value === from) retell(song)
      } else await session.open(to)
    }
    await reopen(to)
    return `rename ${to}  it was ${from}`
  }

  /** A part you repeat goes where it is now, or the song goes on when none has that name. */
  function follow(old: Song, song: Song) {
    const was = partsOf(old).find(({ from }) => from * old.duration === sound.loop.value?.[0])?.name
    retell(song)
    given.listen(song)
    if (was === undefined) return
    const part = partsOf(song).find(({ name }) => name === was)
    sound.repeat(part ? [part.from * song.duration, part.to * song.duration] : null)
  }

  async function setParts(name: string, marks: string) {
    const song = await api.parts(name, marks)
    if (view.value.kind === 'song' && view.value.song.name === name) follow(view.value.song, song)
    await refreshList()
    return null
  }

  return { rename, setParts }
}

/** Opens the list of songs again, if the open song is still one that what was done leaves you on. */
type KeepList = () => (...ours: (string | null)[]) => Promise<void>

/** The songs deleted in this visit, the last one at the end, for `undo` to bring back one after another. */
function createGone() {
  const all = ref<{ name: string; wasOpen: boolean }[]>([])
  const last = computed(() => all.value.at(-1)?.name ?? null)
  const note = (one: { name: string; wasOpen: boolean }) => (all.value = [...all.value, one])
  const has = (name: string) => all.value.some((one) => one.name === name)
  /** Takes the last one of that name off, and answers with it. */
  function take(name: string) {
    const at = all.value.findLastIndex((one) => one.name === name)
    const one = all.value[at]
    if (one) all.value = all.value.toSpliced(at, 1)
    return one
  }
  /** Forgets them all, and answers with the way to have them back. */
  function clear() {
    const were = all.value
    all.value = []
    return () => void (all.value = were)
  }
  return { last, note, has, take, clear }
}

/** Goes to a song and waits until it is the open one. The address takes a moment for that, and then the list of songs closes. */
async function arrive(name: string, { session: { selected }, goTo }: Given) {
  if (selected.value === name) return
  const there = new Promise<void>((done) => {
    const stop = watch(selected, () => {
      stop()
      done()
    })
  })
  goTo(name)
  await there
}

/** Changes what is kept of the songs, and the page with it. */
function createChanges(given: Given) {
  const { api, session, adding } = given
  const { songs, selected, bin, refreshList } = session
  const gone = createGone()
  /** What the server said no to, until you do something else. */
  const wrong = ref('')
  watch([selected, adding.shown], () => (wrong.value = ''))

  /** What was asked for a moment ago. Two quick presses on a button are one, and a later one asks again, in case no answer comes. */
  const under = new Map<string, Promise<string | null>>()

  /** Does it. If that fails, the page says why, and the line that it didn't. */
  function attempt(verb: string, what: string, work: () => Promise<string | null>) {
    const key = `${verb} ${what}`
    const done = under.get(key) ?? work().catch((e: unknown) => {
      wrong.value = e instanceof Error ? e.message : String(e)
      return `${verb}: not done`
    }).finally(() => under.delete(key))
    under.set(key, done)
    setTimeout(() => under.delete(key), 1000)
    wrong.value = ''
    return { done }
  }

  /** The list of songs stays open where it was, unless you have gone to another song meanwhile. */
  function keepList() {
    const was = adding.shown.value
    return async (...ours: (string | null)[]) => {
      if (was !== 'songs' || !ours.includes(selected.value)) return
      await nextTick()
      adding.open('songs')
    }
  }

  async function remove(name: string) {
    const reopen = keepList()
    const from = selected.value
    await api.remove(name)
    gone.note({ name, wasOpen: selected.value === name })
    await refreshList()
    const next = songs.value[0]?.name ?? null
    given.moved(name, next)
    if (selected.value === name) await session.open(next)
    await reopen(from === name ? next : from)
    return `delete ${name}  undo brings it back. Kept 30 days in ${bin.value.folder}`
  }

  async function restore(name: string, at?: number) {
    const reopen = keepList()
    const from = selected.value
    // Off the list at once, so that another `undo` meanwhile brings back the one before.
    const one = gone.take(name)
    const back = await api.restore(name, at).then(
      (there) => there.name,
      (e: unknown) => {
        // What meek refuses it would refuse again. Anything else can be tried again.
        if (one && !(e instanceof Refused)) gone.note(one)
        throw e
      },
    )
    await refreshList()
    // To it only from nowhere, or when you were on it as it went. And not if you have gone on since you asked.
    const goes = selected.value === from && (from === null || one?.wasOpen === true)
    if (goes) await arrive(back, given)
    await reopen(from, goes ? back : from)
    return `restore ${back}`
  }

  return { gone, wrong, attempt, remove, restore, ...createEdits(given, keepList) }
}

/** What each change needs before it is tried, and what works when it can't be. */
export function createCare(given: Given) {
  const { session, adding, demo } = given
  const { songs, selected, view, checks, bin } = session
  const changes = createChanges(given)
  const { attempt } = changes
  const names = () => songs.value.map(({ name }) => name)
  const openName = computed(() => (selected.value !== null && names().includes(selected.value) ? selected.value : undefined))
  const song = computed(() => (view.value.kind === 'song' ? view.value.song : undefined))

  /** What meek is at with a song, which it would lose track of if the song moved. */
  function atWork(name: string): string | undefined {
    const isNew = busy(adding.phase.value) && adding.reading.value === name
    return isNew || busy(checks.value[name]) ? `wait until meek has listened to ${name}` : undefined
  }

  /** Why the open song can't be called this, if it can't. */
  function wrongName(to: string): string | undefined {
    if (to === '') return 'rename <name>'
    if (!SONG_NAME.test(to)) return "use letters, digits, spaces and - _ . ( ) ' ! &"
    const taken = songThere(names(), to)
    if (taken !== undefined && taken !== openName.value) return `you already have ${taken}. Pick another name`
    return to === openName.value ? `it is called ${to} already` : undefined
  }

  function rename(to: string) {
    const from = openName.value
    if (from === undefined) return 'open a song first'
    const making = given.isMaking() ? 'wait until the song is made' : undefined
    return wrongName(to) ?? atWork(from) ?? making ?? attempt('rename', `${from} to ${to}`, () => changes.rename(from, to))
  }

  function parts(typed: string) {
    const name = song.value?.name
    if (name === undefined) return 'open a song first'
    if (typed === '') return '0:00 intro, 0:14 verse. Or parts again, and meek finds them'
    return atWork(name) ?? attempt('parts', `${name} ${typed}`, () => changes.setParts(name, typed === 'again' ? '' : typed))
  }

  function remove(typed: string) {
    const name = songThere(names(), typed)
    if (name === undefined) return names().length > 0 ? `name the song: ${listed(names())}` : 'there is no song to delete'
    return atWork(name) ?? attempt('delete', name, () => changes.remove(name))
  }

  /** `at` picks one of two deleted songs of a name. */
  function restore(typed: string, at?: number) {
    const all = bin.value.deleted.map((one) => one.name)
    // One that was deleted just now is there before the list says so.
    const name = songThere(all, typed) ?? (changes.gone.has(typed) ? typed : undefined)
    if (name === undefined) return all.length > 0 ? `deleted: ${listed(all)}` : 'nothing is deleted'
    const taken = songThere(names(), name)
    if (taken !== undefined) {
      // `undo` would only run into the same, over and over.
      changes.gone.take(name)
      return `you already have ${taken}. Rename that one first`
    }
    return attempt('restore', `${name} ${at ?? ''}`, () => changes.restore(name, at))
  }

  /** A step on the sound comes after the delete, so `undo` is for that step again. Unless it was refused. */
  const stepping = (begin: () => () => void) => () => {
    const [bringBack, forget] = [changes.gone.clear(), begin()]
    return () => {
      forget()
      bringBack()
    }
  }

  return { demo, stepping, gone: changes.gone.last, wrong: changes.wrong, bin, names, selected, openName, song, wrongName, rename, parts, remove, restore }
}

export type Care = ReturnType<typeof createCare>

/** What the last line can do to look after songs. */
export function careCommands({ care }: { care: Care }): Command[] {
  const needs = () => care.demo
  return [
    { verb: 'rename', takes: '<name>', cuts: true, about: 'give the open song another name', needs, run: care.rename },
    { verb: 'parts', takes: '<0:00 intro, …>', about: 'name the open song’s parts, or: parts again', needs, run: care.parts },
    {
      verb: 'delete',
      takes: '<name>',
      about: 'delete a song. It is kept for 30 days',
      needs,
      whole: true,
      // Picked from the songs there are, so that two spaces in a name don't end it.
      choices: () => care.names().map((name) => ({ name, about: name === care.openName.value ? 'the open one' : '' })),
      run: care.remove,
    },
    {
      verb: 'restore',
      takes: '<name>',
      cuts: true,
      about: 'bring a deleted song back',
      needs,
      choices: () => care.bin.value.deleted.map(({ name, days }) => ({ name, about: `${days} days left` })),
      now: () => care.selected.value ?? undefined,
      run: care.restore,
    },
  ]
}
