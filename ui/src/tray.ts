/** The files of a new song: each is sent and heard as it lands, meek says what it takes it for, and a song is made of them. */
import { type Ref, computed, ref, shallowRef } from 'vue'
import { Refused, type api as realApi } from './api'
import { NAME_RULE, SONG_NAME, songThere } from './format'
import { createLanding } from './landing'
import type { Command } from './line'
import type { Is, Song, SongSummary, Tray, TrayFile } from './types'

/** The three files that a cover needs, in the order they stand on the page. */
export const LANES = ['original', 'off-vocal', 'you'] as const
export type LaneName = (typeof LANES)[number]
/** What you can say that a file is. */
export type Place = LaneName | 'singer'

export type Given = {
  api: Pick<typeof realApi, 'tray' | 'again' | 'hold' | 'say' | 'leave' | 'empty' | 'make'>
  songs: Readonly<Ref<readonly Pick<SongSummary, 'name'>[]>>
}

const MIXED = 'the music is in it too. use the recording of your voice alone'
const NOTHING: Tray = { id: '', files: [], says: 'all three are missing', ask: null, missing: [...LANES], wrong: null, name: null, taken: null, known: null, fps: 20, lag: null }
/** Your cover with the music in it stands where your voice alone should. */
export const isFor = (is: Is | null, place: Place) => is === place || (place === 'you' && is === 'cover')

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
    if (typeof at('original')?.wrong === 'string') return 'original'
    return isMixed.value ? 'you' : null
  })
  return { at, strays, isUseless, lanes, others, isMixed, doubt }
}

/** What the new song is called: what you typed, or as its original's file is. */
function createNaming(now: Readonly<Ref<Tray>>, songs: Given['songs']) {
  /** What stands in the fields for its name and its parts, and whether they are open. */
  const [name, sections, isNamed] = [ref(''), ref(''), ref(false)]
  /** It was typed for files that are still to come, so it stays when those that are there go. */
  let isAhead = false
  const typed = computed(() => name.value.trim())
  const names = () => songs.value.map((one) => one.name)
  /** The first name of these that no song has. */
  function free(from: string): string {
    for (let n = 2; ; n++) {
      const next = `${from.slice(0, 60)} ${n}`
      if (songThere(names(), next) === undefined) return next
    }
  }
  /** The song that was made of the same two files. With another name typed, this is a song of its own. */
  const known = computed(() => {
    const there = now.value.known
    return there !== null && (typed.value === '' || songThere([there], typed.value) !== undefined) ? there : null
  })
  /** Another song is called as this one would be, so it gets a number until you say otherwise. */
  const isTaken = computed(() => known.value === null && typed.value === '' && now.value.taken !== null)
  const title = computed(() => {
    const { name: found } = now.value
    const own = isTaken.value && found !== null ? free(found) : found
    return known.value ?? (typed.value || (own ?? ''))
  })
  const wrongName = computed(() => {
    if (known.value !== null || title.value === '') return undefined
    const there = songThere(names(), title.value)
    if (there !== undefined) return `you already have a song called ${there}. pick another name, or type new song ${there} to give it other files`
    return SONG_NAME.test(title.value) ? undefined : NAME_RULE
  })
  function call(as: string) {
    name.value = as
    isAhead = true
  }
  /** What was typed goes with the files it was typed for, or the next song would be called so. */
  function forget(isNext = false) {
    if (!(isNext && isAhead)) [name.value, sections.value, isNamed.value] = ['', '', false]
    isAhead = false
  }
  return { name, sections, isNamed, known, title, isTaken, wrongName, call, forget }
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

export type Queue = ReturnType<typeof createQueue>
export type Places = ReturnType<typeof createPlaces>

export function createTray({ api, songs }: Given) {
  const now = shallowRef(NOTHING)
  const queue = createQueue()
  const { busy, failed, next } = queue
  /** Opens the browser's window to pick files, for one place or for all, and `isNew` if the form was not open before. Only the page can do that. */
  const picker = shallowRef<(to?: Place, isNew?: boolean) => void>(() => undefined)
  const places = createPlaces(now, failed)
  const { call, forget, ...naming } = createNaming(now, songs)
  const { title, sections, known, wrongName } = naming
  const { held, ...landing } = createLanding({ api, now, queue, places, forget })

  /** The song, or null if there is none. Then the files are still here, and one of them may say why. With `isUnsung` it gets no take of what is there for one. */
  function make({ anyway = false, isUnsung = false }: { anyway?: boolean; isUnsung?: boolean } = {}): Promise<Song | null> {
    failed.value = null
    const work = async () => {
      try {
        return await api.make({ id: now.value.id, name: title.value, sections: sections.value, anyway, own: known.value === null, unsung: isUnsung })
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        now.value = await api.tray()
        throw now.value.files.length > 0 ? e : new Error('another window has made a song of these files, or emptied the form')
      }
    }
    return next(work, { kind: 'making' })
  }
  /** The song has all of it by now, and the next one starts with nothing. */
  function clear() {
    held.clear()
    forget()
    now.value = NOTHING
  }
  /** Why no song can be made of the files yet. */
  function stands(anyway = false): string | undefined {
    const { ask, missing, says } = now.value
    if (busy.value) return busy.value.kind === 'making' ? 'meek is making your song' : 'wait until meek has listened'
    if (ask) return ask.text
    if (missing.length > 0) return says
    return !anyway && places.doubt.value ? `${says}. put that right, or type finish anyway` : wrongName.value
  }
  return { now, busy, failed, picker, ...places, ...naming, ...landing, call, fileAt: (n: number) => held.get(n), make, clear, stands }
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
/** The same for a file that was dropped on a lane, which may have come out in another one. */
export async function landed(tray: TrayState, verb: string, name: string, done: Promise<unknown>): Promise<string | null> {
  const why = await came(tray, verb, done)
  const file = tray.now.value.files.find((one) => one.file === name)
  if (why !== null || !file || (file.is !== null && VERBS[file.is] === verb)) return why
  return file.is === null ? `pick files  ${tray.now.value.says}` : `${VERBS[file.is]} ${name}`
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
