/** The files of a new song: each is sent and heard as it lands, meek says what it takes it for, and a song is made of them. */
import { type Ref, computed, ref, shallowRef } from 'vue'
import { Refused, type api as realApi } from './api'
import { SONG_NAME, songThere } from './format'
import type { Command } from './line'
import type { Is, Song, SongSummary, Tray, TrayFile } from './types'

/** The three files that a cover needs, in the order they stand on the page. */
export const LANES = ['original', 'off-vocal', 'you'] as const
export type LaneName = (typeof LANES)[number]
/** What you can say that a file is. */
export type Place = LaneName | 'singer'

type Given = {
  api: Pick<typeof realApi, 'tray' | 'hold' | 'say' | 'leave' | 'empty' | 'make'>
  songs: Readonly<Ref<readonly Pick<SongSummary, 'name'>[]>>
}

const MIXED = 'the music is in it too. use the recording of your voice alone'
const NOTHING: Tray = { id: '', files: [], says: 'all three are missing', ask: null, missing: [...LANES], wrong: null, name: null, taken: null, known: null, fps: 20, lag: null }
/** So many files can wait at once. */
const MOST = [1, 2, 3, 4]

/** Your cover with the music in it stands where your voice alone should. */
const isFor = (is: Is | null, place: Place) => is === place || (place === 'you' && is === 'cover')

/** What each file is taken for, and what is left to do about them. */
function createPlaces(now: Readonly<Ref<Tray>>, failed: Readonly<Ref<Failure | null>>) {
  const at = (place: Place) => now.value.files.find(({ is }) => is === place) ?? now.value.files.find(({ is }) => isFor(is, place))
  /** Files without a place, but for those that a question is about. Once there is only one place left, nothing that is still to come would tell what they are. */
  const strays = computed(() => (now.value.ask ? [] : now.value.files.filter(({ is }) => is === null)))
  const isUseless = ({ wrong }: TrayFile) => wrong !== null || now.value.missing.length < 2
  /** The file of a lane. One that can't be used stands where the one that is missing would. */
  const fileOf = (lane: LaneName) => at(lane) ?? (now.value.missing.length === 1 && now.value.missing[0] === lane ? strays.value[0] : undefined)
  /** What is wrong with a file that stands in a lane. */
  function whyNot(file: TrayFile): string | undefined {
    if (failed.value?.n === file.n) return failed.value.why
    // Also if you have said so yourself.
    if (file.is === 'cover') return MIXED
    return file.wrong ?? (file.is === null ? file.says : null) ?? undefined
  }
  const lanes = computed(() =>
    LANES.map((name) => {
      const file = fileOf(name)
      return { name, file, wrong: file && whyNot(file) }
    }),
  )
  /** Those that no lane shows, such as your cover with your voice alone beside it. The singer stands in the lane of the original, and a question names its files itself. */
  const others = computed(() => {
    const seen = [...lanes.value.map(({ file }) => file?.n), at('singer')?.n, ...(now.value.ask?.choices ?? []).map(({ n }) => n)]
    return now.value.files.filter(({ n }) => !seen.includes(n))
  })
  /** Something else is in the file that is given as your voice. */
  const isMixed = computed(() => at('you')?.is === 'cover' || typeof at('you')?.wrong === 'string')
  /** Which lane's file has to be another one, or isn't meant. */
  const doubt = computed<LaneName | null>(() => {
    if (now.value.wrong !== null) return 'off-vocal'
    return isMixed.value ? 'you' : null
  })
  return { at, strays, isUseless, lanes, others, isMixed, doubt }
}

/** What the new song is called: what you typed, or as its original's file is. */
function createNaming(now: Readonly<Ref<Tray>>, songs: Given['songs']) {
  /** What stands in the field. */
  const name = ref('')
  const names = () => songs.value.map((one) => one.name)
  /** The first name of these that no song has. */
  function free(from: string): string {
    for (let n = 2; ; n++) {
      const next = `${from.slice(0, 60)} ${n}`
      if (songThere(names(), next) === undefined) return next
    }
  }
  /** Another song is called as this one would be, so it gets a number until you say otherwise. */
  const isTaken = computed(() => now.value.known === null && name.value.trim() === '' && now.value.taken !== null)
  const title = computed(() => {
    const { known, name: found } = now.value
    const own = isTaken.value && found !== null ? free(found) : found
    return known ?? (name.value.trim() || (own ?? ''))
  })
  const wrongName = computed(() => {
    if (now.value.known !== null || title.value === '') return undefined
    const there = songThere(names(), title.value)
    if (there !== undefined) return `you already have a song called ${there}: pick another name`
    return SONG_NAME.test(title.value) ? undefined : "a name has letters, digits, spaces and - _ . ( ) ' ! &"
  })
  return { name, title, isTaken, wrongName }
}

/** Why something didn't work, and which file that is about. */
type Failure = { why: string; n?: number | undefined }
/** What meek is at. `to` is what you gave the file as. */
export type Busy = { kind: 'hearing'; file: string; to?: Place | undefined } | { kind: 'making' }

/** One thing after another, so that every answer is about all the files there are. */
function createQueue() {
  const busy = shallowRef<Busy | null>(null)
  const failed = shallowRef<Failure | null>(null)
  let last: Promise<unknown> = Promise.resolve()
  function next<T>(work: () => Promise<T>, doing: Busy | null = null): Promise<T | null> {
    const done = last.then(async () => {
      if (doing) busy.value = doing
      try {
        return await work()
      } catch (e) {
        failed.value = { why: e instanceof Error ? e.message : String(e), n: e instanceof Refused ? e.n : undefined }
        return null
      } finally {
        if (last === done) busy.value = null
      }
    })
    last = done
    return done
  }
  return { busy, failed, next }
}

type Queue = ReturnType<typeof createQueue>
type Places = ReturnType<typeof createPlaces>

/** Files on their way in, and what else changes which files there are. */
function createLanding(api: Given['api'], now: Ref<Tray>, { failed, next }: Queue, { at, strays, isUseless }: Places) {
  /** The files themselves, for as long as the page is open. */
  const held = new Map<number, File>()
  const take = async (asked: Promise<Tray>) => void (now.value = await asked)

  /** Where the next file goes: into its lane, or in the place of one that is of no use. Those that came with it stay, so that you read what is wrong with them. */
  function placeFor(batch: ReadonlySet<number>, to?: Place): number | undefined {
    const [there, old] = [to && at(to), strays.value.find((one) => isUseless(one) && !batch.has(one.n))]
    return there?.n ?? old?.n ?? MOST.find((n) => now.value.files.every((one) => one.n !== n))
  }
  /** What you say counts. A file that is dropped on a lane may still be moved by its sound, because the lanes are nearly all of the page. */
  async function hear(file: File, batch: Set<number>, { to, isPicked }: { to?: Place | undefined; isPicked: boolean }) {
    const n = placeFor(batch, to)
    if (n === undefined) throw new Error('meek sorts four files at most. change one of them, or leave one out')
    batch.add(n)
    held.set(n, file)
    await take(api.hold(n, file))
    const heard = now.value.files.find((one) => one.n === n)
    if (to === undefined || !heard || heard.wrong !== null || isFor(heard.is, to)) return
    if (isPicked || heard.by !== 'sound') await take(api.say(n, to))
  }
  /** Sends the files and has them heard, one after another. */
  function land(files: readonly File[], to?: Place, isPicked = false): Promise<unknown> {
    failed.value = null
    const batch = new Set<number>()
    // Three at once are another song.
    if (files.length >= LANES.length && now.value.files.length > 0) void next(() => take(api.empty()))
    return Promise.all(files.map((file) => next(() => hear(file, batch, { to, isPicked }), { kind: 'hearing', file: file.name, to })))
  }
  /** Something else about the files that are there. */
  function change(asked: () => Promise<Tray>): Promise<void | null> {
    failed.value = null
    return next(() => take(asked()))
  }
  const say = (n: number, is: Is) => change(() => api.say(n, is))
  /** The second time leads back to what meek had told by itself, if you have only said it by swapping. */
  function swap(): Promise<void | null> {
    failed.value = null
    return next(async () => {
      const { n, by } = at('original') ?? {}
      if (n === undefined) return
      if (by === 'you') await take(api.say(n, null))
      if (at('original')?.n === n) await take(api.say(n, 'off-vocal'))
    })
  }
  return { held, take, land, look: () => change(api.tray), say, swap, leave: (n: number) => change(() => api.leave(n)) }
}

export function createTray({ api, songs }: Given) {
  const now = shallowRef(NOTHING)
  const queue = createQueue()
  const { busy, failed, next } = queue
  const sections = ref('')
  /** Opens the browser's window to pick files, for one place or for all. Only the page can do that. */
  const picker = shallowRef<(to?: Place) => void>(() => undefined)
  const places = createPlaces(now, failed)
  const naming = createNaming(now, songs)
  const { held, take, ...landing } = createLanding(api, now, queue, places)

  /** The song, or null if there is none. Then the files are still here, and one of them may say why. */
  function make(anyway: boolean): Promise<Song | null> {
    failed.value = null
    const work = async () => {
      try {
        return await api.make({ id: now.value.id, name: naming.title.value, sections: sections.value, anyway })
      } catch (e) {
        if (e instanceof Refused) await take(api.tray())
        throw e
      }
    }
    return next(work, { kind: 'making' })
  }
  /** The song has all of it by now, and the next one starts with nothing. */
  function clear() {
    held.clear()
    naming.name.value = ''
    sections.value = ''
    now.value = NOTHING
  }
  /** Why no song can be made of the files yet. */
  function stands(anyway = false): string | undefined {
    const { ask, missing, says } = now.value
    if (busy.value) return busy.value.kind === 'making' ? 'meek is making your song' : 'wait until meek has listened'
    if (ask) return ask.text
    if (missing.length > 0) return says
    return !anyway && places.doubt.value ? `${says}. put that right, or type finish anyway` : naming.wrongName.value
  }
  return { now, busy, failed, sections, picker, ...places, ...naming, ...landing, fileAt: (n: number) => held.get(n), make, clear, stands }
}
export type TrayState = ReturnType<typeof createTray>

/** The word that says which file is meant, on the line and on the page. */
export const VERBS = { original: 'original', 'off-vocal': 'off-vocal', you: 'vocal', cover: 'vocal', singer: 'singer' } as const satisfies Record<Is, string>
const isPlace = (is: string): is is Place => is in VERBS && is !== 'cover'
const placeOf = (verb: string) => Object.entries(VERBS).flatMap(([is, one]) => (one === verb && isPlace(is) ? [is] : []))[0]

/** What came of a file, to stand on the last line in the place of its name. */
export async function came({ now, failed }: TrayState, verb: string, done: Promise<unknown>): Promise<string | null> {
  await done
  const place = placeOf(verb)
  const why = failed.value?.why ?? now.value.files.find(({ is }) => place !== undefined && isFor(is, place))?.wrong
  return typeof why === 'string' ? `${verb}  ${why}` : null
}

/** `original`, `off-vocal` and the others, with a file that waits already or with none. */
export function fileFor(tray: TrayState, verb: string, file: string): ReturnType<Command['run']> {
  const place = placeOf(verb)
  if (place === undefined) return
  const there = tray.now.value.files.find((one) => file !== '' && one.file.toLowerCase() === file.toLowerCase())
  if (!there) {
    tray.picker.value(place)
    return
  }
  // A cover is an answer to who sings in it, and no voice alone.
  const answer = tray.now.value.ask?.choices.find(({ n, is }) => n === there.n && isFor(is, place))
  return { done: came(tray, verb, tray.say(there.n, answer?.is ?? place)) }
}
