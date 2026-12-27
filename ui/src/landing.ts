/** Files on their way into the form for a new song: where each is heard, which one it takes the place of, and which one stays. */
import type { Ref } from 'vue'
import { type Given as FromTray, LANES, type Place, type Places, type Queue, isFor } from './tray'
import type { Is, Tray, TrayFile } from './types'

/** So many files can wait at once. */
const MOST = [1, 2, 3, 4]
const IN_WORDS: Record<Is, string> = { original: 'the original', 'off-vocal': 'the off-vocal', you: 'your voice', cover: 'your voice', singer: 'the original singer' }

/** How files came. What is picked for a place is meant for it. With `isNew`, they were dropped where no form was open. */
export type Came = { to?: Place | undefined; isPicked?: boolean; isNew?: boolean }
/** `forget` is for what was typed about the files that go. */
type Given = Pick<FromTray, 'api'> & { now: Ref<Tray>; queue: Pick<Queue, 'failed' | 'next'>; places: Pick<Places, 'at' | 'strays' | 'isUseless'>; forget: (isNext?: boolean) => void }

/** The files that wait, as the server has them, and what the page itself knows of them. */
function createHeld({ api, now, forget }: Given) {
  /** The files themselves, for as long as the page is open. */
  const held = new Map<number, File>()
  /** Those that were dropped on the lane they are in. Nobody has said a word about them. */
  const dropped = new Set<number>()
  const take = async (asked: Promise<Tray>) => void (now.value = await asked)
  const fileIn = (n: number) => now.value.files.find((one) => one.n === n)

  async function hold(n: number, file: File) {
    held.set(n, file)
    dropped.delete(n)
    await take(api.hold(n, file))
  }
  async function say(n: number, to: Place, isPicked: boolean) {
    if (isPicked) dropped.delete(n)
    else dropped.add(n)
    await take(api.say(n, to))
  }
  async function leave(n: number) {
    await take(api.leave(n))
    held.delete(n)
  }
  /** All of them go, and `asked` brings what comes instead. */
  async function empty(asked: () => Promise<Tray> = api.empty, isNext = false) {
    await take(asked())
    held.clear()
    dropped.clear()
    forget(isNext)
  }
  /** Where the very same file is already, as far as this page has seen it. */
  function placeOfSame({ name, size, lastModified }: File): number | undefined {
    const isSame = ([n, one]: [number, File]) => fileIn(n)?.file === name && one.name === name && one.size === size && one.lastModified === lastModified
    return [...held].find(isSame)?.[0]
  }
  return { held, dropped, take, fileIn, hold, say, leave, empty, placeOfSame }
}
type Held = ReturnType<typeof createHeld>

type Goes = { to: Place; isPicked: boolean; old?: TrayFile | undefined }
/** Puts a file that has been heard into the lane it came for, in the place of the one there. That one stays if the new one is of no use, or belongs elsewhere. */
function createSettling({ api, now }: Given, { take, fileIn, say, leave }: Held) {
  /** The one that was there is still better than this one. */
  async function refuse({ n, file, wrong }: TrayFile, { to, old }: Goes) {
    await leave(n)
    if (old?.by === 'you') await take(api.say(old.n, to))
    throw new Error(`${file}: ${wrong}`)
  }
  /** The lanes are nearly all of the page, so what a dropped file sounds like or is called counts more than where it fell. While others are still to come, they may tell. */
  function isMeant({ n, is }: TrayFile, { to, isPicked, old }: Goes): boolean {
    if (isPicked) return true
    if (is !== null) return isFor(is, to)
    const isAnswer = now.value.ask?.choices.some((one) => one.n === n && isFor(one.is, to)) === true
    return old !== undefined || isAnswer || now.value.missing.length < 2
  }
  async function put(n: number, { to, isPicked }: Goes) {
    if (!isFor(fileIn(n)?.is ?? null, to)) await say(n, to, isPicked)
  }
  /** Where one file has a lane, two are there for a moment, to see which of them stays. */
  async function replace(n: number, goes: Goes, old: TrayFile) {
    const placed = fileIn(n)
    if (!goes.isPicked && placed && placed.wrong !== null && old.wrong === null) await refuse(placed, goes)
    await leave(old.n)
    await put(n, goes)
  }
  return async function settle(heard: TrayFile, goes: Goes) {
    const { n, is, wrong } = heard
    const isUnreadable = is === null && wrong !== null
    if (isUnreadable && goes.old) await refuse(heard, goes)
    if (isUnreadable || !isMeant(heard, goes)) return
    await put(n, goes)
    if (goes.old) await replace(n, goes, goes.old)
  }
}

/** Has one file after another heard, and finds a place for it. */
function createHearing(given: Given, files: Held) {
  const { api, places: { at, strays, isUseless } } = given
  const { take, fileIn, hold, say, placeOfSame } = files
  const settle = createSettling(given, files)
  /** Where the next file is heard: in the place of one that is of no use, or a free one. Those that came with it stay, so that you read what is wrong with them. */
  const placeFor = (batch: ReadonlySet<number>) => strays.value.find((one) => isUseless(one) && !batch.has(one.n))?.n ?? MOST.find((n) => fileIn(n) === undefined)
  /** The file is there already, and may only stand in the wrong lane. */
  async function comeAgain({ n, is, by, file }: TrayFile, { to, isPicked = false }: Came) {
    if (to === undefined || isFor(is, to)) return
    if (!isPicked || by === 'sound') throw new Error(is === null ? `${file} is here already` : `${file} is ${IN_WORDS[is]} already`)
    await say(n, to, true)
  }
  /** Into its lane, if it came for one. `was` is the file that was there. */
  async function goIn(n: number, { to, isPicked = false }: Came, was?: TrayFile) {
    const heard = fileIn(n)
    if (to !== undefined && heard) await settle(heard, { to, isPicked, old: was?.n === n ? undefined : was })
  }
  return async function hear(file: File, batch: Set<number>, how: Came) {
    // All windows have the same four places, and another one may have filled them since.
    await take(api.tray())
    const same = fileIn(placeOfSame(file) ?? 0)
    if (same) return comeAgain(same, how)
    const was = how.to && at(how.to)
    const n = placeFor(batch) ?? was?.n
    if (n === undefined) throw new Error('meek sorts four files at most. leave one out, or start over')
    batch.add(n)
    await hold(n, file)
    await goIn(n, how, was)
  }
}

export function createLanding(given: Given) {
  const { api, now, queue: { failed, next }, places: { at }, forget } = given
  const files = createHeld(given)
  const { held, dropped, take, empty } = files
  const hear = createHearing(given, files)
  /** Only the files of a song that is there wait, for another take. */
  let isAgain = false

  /** Sends the files and has them heard, one after another. */
  function land(all: readonly File[], how: Came = {}): Promise<unknown> {
    failed.value = null
    isAgain = false
    const batch = new Set<number>()
    void next(async () => {
      const waiting = now.value.files.length
      // Three at once are another song, and so is whatever comes from elsewhere while three wait here.
      const isOther = waiting > 0 && (all.length >= LANES.length || (how.isNew === true && waiting >= LANES.length))
      if (isOther) await empty(api.empty, true)
    })
    return Promise.all(all.map((file) => next(() => hear(file, batch, how), { kind: 'hearing', file: file.name, to: how.to })))
  }
  /** Something else about the files that are there. */
  function change(work: () => Promise<void>): Promise<void | null> {
    failed.value = null
    return next(work)
  }
  /** Nobody looks at the form any more. What was typed for no file goes, and so do the files of a song that has them itself. */
  function close() {
    if (isAgain) void next(() => empty())
    else if (now.value.files.length === 0) forget()
    isAgain = false
  }
  return {
    held,
    land,
    close,
    /** What meek says of a file, in the lane it is in. */
    wordsOf: ({ n, by, says }: TrayFile) => (by === 'you' && dropped.has(n) ? 'dropped here' : (says ?? undefined)),
    look: () => change(() => take(api.tray())),
    say: (n: number, is: Is) => change(() => take(api.say(n, is))),
    startOver: () => change(() => empty()),
    async leave(n: number) {
      await change(() => files.leave(n))
      if (now.value.files.length === 0) forget()
    },
    /** The files of a song that is there, so that only another take of yours is missing. */
    again(song: string) {
      failed.value = null
      isAgain = true
      return next(() => empty(() => api.again(song)), { kind: 'hearing', file: song })
    },
    /** The second time leads back to what meek had told by itself, if you have only said it by swapping. */
    swap: () =>
      change(async () => {
        const { n, by } = at('original') ?? {}
        if (n === undefined) return
        if (by === 'you') await take(api.say(n, null))
        if (at('original')?.n === n) await take(api.say(n, 'off-vocal'))
      }),
  }
}
