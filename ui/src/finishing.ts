/** The finished song: meek makes it, the page plays it, and you save it. */
import { type Ref, type ShallowRef, computed, ref, shallowRef, toRaw, watch } from 'vue'
import type { Adding, AddingState } from './adding'
import { Refused, type api as realApi } from './api'
import { BLOCKS } from './blocks'
import { FIVE, blockIn, evenedIn } from './chain'
import { finishNew } from './covering'
import { same } from './goal'
import { clock } from './format'
import { type Command, listed } from './line'
import { changed } from './mixing'
import { type Page, firstForBlocks } from './page'
import { type Rack, type Setup, isSame } from './rack'
import type { Opened } from './racks'
import { createOpening } from './opening'
import { fetched, openAgain } from './reopening'
import { createSaving } from './saving'
import type { View } from './session'
import type { Sound } from './sound'
import type { Review } from './review'
import type { Doubt, Finished, Say, Song, Unit } from './types'
import { called } from './verdict'
import { type Left, setBy, wantedOf } from './wanted'

/** The one thing to press for a song with a vocal, which has your color. With `match` here it has that again, everywhere, and `finish` stands plain beside it. */
const FIRST: 'finish' | 'match' = 'finish'

export type Given = {
  api: Pick<typeof realApi, 'finish' | 'finished' | 'saved' | 'song'>
  view: Readonly<Ref<View>>
  opened: Readonly<Ref<Opened>>
  adding: Pick<AddingState, 'open' | 'close' | 'isMaking'> & { shown: Readonly<Ref<Adding | null>> }
  /** What you keep as it is. */
  review: Pick<Review, 'held' | 'keep'>
  sound: Pick<Sound, 'finished' | 'hear' | 'solo' | 'ear' | 'playing'>
  /** The open take is another recording and has other numbers now, because meek has listened to it once more. */
  heardAgain: (song: Song) => void
  /** There is more to say about the open song. Nothing starts anew. */
  retell: (song: Song) => void
  /** The takes you left with something turned, also before the page was loaded, each with the finished song it had then. */
  left: Set<string>
  refreshList: () => Promise<void>
  /** Whether you are typing, or on your way to another place. A pane that opens by itself would end that. */
  isBusy: () => boolean
  /** Whether you were at the blocks of this take when the page was loaded anew. */
  wasAtBlocks: (take: string) => boolean
  /** Has the last line say something that nobody has just asked for. */
  tell: (text: string) => void
  /** Hands a file to the browser. */
  hand?: (file: Blob, name: string) => void
  /** The hosted demo has no server that could make one. */
  demo?: string | undefined
}
/** What a song is made from: the take, how everything was set, and which blocks you keep as they are. `visit` is the time you were on that take. */
type From = Left & { song: string; take: string; visit: number }
/** A song that was made. `setup` is what the blocks were set to by it. Without `sound`, there was no room to play it. */
export type Made = Omit<Finished, 'chain' | 'mine'> & From & { blob: Blob; sound: AudioBuffer | null }

/** How long a song is. A second that has only begun doesn't count, as in the command. */
export const lengthOf = ({ seconds }: Pick<Made, 'seconds'>) => clock(Math.floor(seconds))

/** `1:12, as loud as the original, 3 things stay`. */
function summed({ seconds, loud, says }: Pick<Made, 'seconds' | 'loud' | 'says'>): string {
  const stays = says.length === 1 ? '1 thing stays' : `${says.length} things stay`
  return [lengthOf({ seconds }), loud.split(':', 1)[0], ...(says.length > 0 ? [stays] : [])].join(', ')
}

/** The same setup, but for the knobs of what is off: nobody hears those. */
function heardOf(setup: Setup): Setup {
  const off = setup.chain.filter(({ on }) => !on).map(({ unit }) => unit)
  return { ...setup, live: new Set([...setup.live].filter((unit) => !off.includes(unit))) }
}

/** Whether you have set anything: turned a knob, or switched a block off. A new take has all of them on again. */
function isSet({ now, start }: Rack): boolean {
  const { chain, yours } = now()
  return yours.size > 0 || chain.some(({ id, on }) => on !== blockIn(start.chain, id).on)
}

/** What you have set that is still off by itself: `finish` leaves it, so only you can change that. Not what you keep, or you would be told again. */
function apartIn(rack: Rack, held: ReadonlySet<Unit>) {
  const { yours } = rack.now()
  return rack.units.filter((unit) => yours.has(unit) && rack.fits(unit) && !held.has(unit)).map((unit) => ({ name: BLOCKS[unit].name, word: rack.words.value[unit].word.toLowerCase() }))
}

/** The blocks of which you have turned something that meek had set in another way in some parts, and which those are. */
const evenedOf = (rack: Rack) =>
  rack
    .now()
    .chain.filter(({ on }) => on)
    .flatMap((b) => {
      const parts = evenedIn(b).map(called)
      return parts.length > 0 ? [{ name: BLOCKS[b.unit].name, parts: listed(parts) }] : []
    })

const sorted = (all: ReadonlySet<string>) => [...all].toSorted()

/** What is there of the open take, and whether it is still what the blocks are set to. */
function createKept({ view, opened, review, sound }: Given) {
  const song = computed(() => (view.value.kind === 'song' ? view.value.song : null))
  const take = computed(() => song.value?.check?.time)
  const rack = computed(() => (opened.value.kind === 'ready' ? opened.value.rack : null))
  /** Counts how often another take was opened, or the same one anew. Under another name it is still the one. */
  const visit = ref(0)
  /** What this take is opened with next time, as the finished song has it. Nothing for one without a song, which starts again. */
  const back = shallowRef<Setup | null>(null)
  /** The finished song that was there when this take was opened, while its file is on its way. */
  const coming = shallowRef<From | null>(null)
  watch(
    take,
    () => {
      visit.value += 1
      back.value = null
      coming.value = null
    },
    { flush: 'sync' },
  )
  /** What meek is making now. */
  const asked: ShallowRef<From | null> = shallowRef(null)
  const made = shallowRef<Made | null>(null)
  /** Why there is none. */
  const refused = shallowRef<{ kind: Doubt['kind']; why: string; says: readonly Say[] } | null>(null)

  /** Whether the song would still be of this take and these knobs. A match that has begun is about to turn them. */
  function isStill({ visit: of, setup, held }: From): boolean {
    const now = rack.value?.now()
    if (now === undefined || of !== visit.value || rack.value?.matching.value !== null) return false
    return isSame(now, setup) && same([sorted(now.yours), sorted(review.held.value)], [sorted(setup.yours), sorted(held)])
  }
  const isWorking = computed(() => asked.value !== null && isStill(asked.value))
  /** Whether a finished song is on its way, from the moment its take opens. A knob that turns meanwhile is heard, and makes it an older one. */
  const isComing = computed(() => {
    if (opened.value.kind === 'opening') return Boolean(song.value?.finished)
    return coming.value !== null && rack.value !== null && isSame(heardOf(rack.value.now()), heardOf(coming.value.setup))
  })
  const fits = computed(() => made.value !== null && rack.value !== null && made.value.visit === visit.value && isSame(heardOf(rack.value.now()), heardOf(made.value.setup)))
  // `you` is the file for as long as it fits. A knob is heard the moment it turns, so this can't wait.
  watch(
    () => (fits.value ? (made.value?.sound ?? null) : null),
    (file) => sound.finished(file),
    { flush: 'sync' },
  )
  /** What there is to say about the finished song, which is known before its file is here. */
  const about = computed<Finished | Made | null>(() => made.value ?? (opened.value.kind === 'opening' || coming.value !== null ? (song.value?.finished ?? null) : null))
  return { song, take, visit, rack, back, coming, asked, made, refused, isStill, isWorking, isComing, fits, about }
}
export type Kept = ReturnType<typeof createKept>

/** What you turn is gone once you open another song, or load the page anew. A finished song comes back as it was made, and any other take starts again. Back on it, the last line says what is lost, and only if something is. */
function tellOnReturn({ view, tell, left }: Given, { song, take, rack, back }: Kept, isThere: Readonly<Ref<boolean>>) {
  /** With a newer song nothing is lost: it was made from what you had turned while the page went. */
  const here = () => `${take.value}|${song.value?.finished?.id ?? ''}`
  watch(
    () => (rack.value ? !isSame(heardOf(rack.value.now()), heardOf(back.value ?? rack.value.start)) : null),
    (isTurned) => {
      if (take.value === undefined || isTurned === null) return
      if (isTurned) left.add(here())
      else left.delete(here())
    },
    { flush: 'sync' },
  )
  watch(view, (now, was) => {
    if (was.kind === 'song' || song.value === null || !isThere.value) return
    if (!left.has(here())) return
    const { name, finished } = song.value
    tell(`song ${name}  ${finished ? 'as you finished it. what you turned after that is gone' : 'its blocks start again'}`)
  })
}

/**
 * Whatever came of it, a take that an older meek heard may have been listened to once more, and of a song that one measured it is
 * known by now whether its files are wrong. It is still the same take, and what you have set stays.
 */
async function hearAgain({ api, heardAgain, retell }: Pick<Given, 'api' | 'heardAgain' | 'retell'>, { was, name }: { was: Song; name: string }, from: From, isHere: () => boolean) {
  const now = await api.song(name).catch(() => null)
  if (now?.check?.time !== from.take || !isHere()) return
  if (was.check?.looked !== false) retell(now)
  else if (now.check.looked === true) heardAgain(now)
}

/** Has meek make the song. Nothing on the page changes before all of it is here. */
function createMaking({ api, opened, review, heardAgain, retell, refreshList }: Given, { song, take, visit, rack, back, asked, made, refused, isStill }: Kept, show: (isSong: boolean) => void) {
  /** Why it didn't work, until you do something else. */
  const wrong = ref('')
  /** You have said of this take that meek is wrong about its files. */
  const isAnyway = ref(false)
  watch(take, () => (isAnyway.value = false), { flush: 'sync' })

  /** Why an answer is no longer wanted. Whoever has asked again meanwhile hears of that one. */
  function dropped(from: From): string | null {
    if (asked.value !== from) return null
    if (visit.value === from.visit) return 'finish  dropped, you changed something. finish again'
    const isNewer = song.value?.name === from.song && take.value !== from.take
    return isNewer ? 'finish  dropped, a newer vocal came in. finish again' : `finish  dropped, you left ${from.song} meanwhile`
  }

  /** The blocks and the sound change together, once both are here. */
  function arrive(now: Rack, from: From, came: { answer: Finished; blob: Blob; sound: AudioBuffer | null }): string {
    const { chain, mine: _, ...about } = came.answer
    const isAgain = made.value !== null
    // You may have turned something and back again meanwhile. The way back leads to before the song, and not to there.
    if (opened.value.kind === 'ready') opened.value.undo.begin()
    now.go(setBy({ setup: now.now(), held: from.held }, chain))
    made.value = { ...about, ...from, setup: now.now(), blob: came.blob, sound: came.sound }
    back.value = now.now()
    refused.value = null
    // The list of songs has it now, and its take a number.
    const open = toRaw(song.value)
    if (open) retell({ ...open, ...(isAnyway.value && { wrong: null }), finished: came.answer, ...(open.numbered && { numbered: [...new Set([...open.numbered, from.take])] }) })
    void refreshList().catch(() => undefined)
    const moved = now.units.filter((unit) => changed(from.setup, now.now(), [unit]).length > 0).map((unit) => BLOCKS[unit].name)
    show(true)
    // A phone has room for the start of it, and the rest is in the pane.
    const others = isAgain && moved.length > 0 ? `${moved.join(', ')} moved too. ` : ''
    return `finish  ${others}${summed(about)}`
  }

  async function make(from: From): Promise<string | null> {
    const answer = await api.finish(from.song, { take: from.take, ...wantedOf(from), anyway: isAnyway.value })
    if (!isStill(from)) return dropped(from)
    // It may have another name by now.
    const file = await fetched(api, song.value?.name ?? from.song, answer.id)
    // With other parts, the same take has another rack by now.
    const now = rack.value
    return now && isStill(from) && asked.value === from ? arrive(now, from, { answer, ...file }) : dropped(from)
  }

  function failed(from: From, e: unknown): string | null {
    if (asked.value !== from || !isStill(from)) return dropped(from)
    const why = e instanceof Error ? e.message : String(e)
    if (e instanceof Refused && e.says) {
      // An older meek only says where another file is dropped.
      refused.value = { kind: e.kind ?? (e.says.some(({ line }) => line?.startsWith('new')) ? 'strangers' : 'mixed'), why, says: e.says }
      show(false)
      return `finish  ${why}`
    }
    wrong.value = why
    // Another window may have a newer take. Then the list says so, and opening the song again gets that one.
    void refreshList().catch(() => undefined)
    return 'finish: not done'
  }

  function start() {
    const [now, open] = [rack.value, song.value]
    if (!now || !open?.check) return undefined
    const from = { song: open.name, take: open.check.time, visit: visit.value, setup: now.now(), held: review.held.value }
    asked.value = from
    const done = make(from)
      .catch((e: unknown) => failed(from, e))
      .finally(() => {
        if (asked.value === from) asked.value = null
        // It may have another name by now.
        if (open.check?.looked === false || open.music === null) void hearAgain({ api, heardAgain, retell }, { was: open, name: song.value?.name ?? from.song }, from, () => visit.value === from.visit)
      })
    return { done, meanwhile: 'finish  making the song', isNews: true }
  }
  return { wrong, isAnyway, start }
}

/** Makes the song of a new take that nobody looks at, with every block as it comes. */
const finishingAway = ({ api, refreshList }: Pick<Given, 'api' | 'refreshList'>) =>
  async function finishAway({ name, check }: Song, anyway: boolean): Promise<string | null> {
    if (!check) return null
    const asItComes: Left = { setup: { chain: FIVE, live: new Set(), yours: new Set() }, held: new Set() }
    try {
      await api.finish(name, { take: check.time, ...wantedOf(asItComes), anyway })
    } catch (e) {
      return `finish  ${name}: ${e instanceof Error ? e.message : String(e)}`
    }
    await refreshList().catch(() => undefined)
    return `finish  ${name} is finished, and in your songs`
  }

export function createFinishing(given: Given) {
  const { adding, review, demo } = given
  const kept = createKept(given)
  const { song, take, rack, made, refused, isWorking, isComing, fits, about } = kept
  /** Whether this meek can finish songs. An older one, and the demo, go on with `match`. */
  const isThere = computed(() => demo === undefined && (song.value?.finished !== undefined || song.value?.music !== undefined))

  const { show, begin, hasPane } = createOpening(given, kept)
  /** Whether the finished song was never saved. A new take takes its place. */
  const isUnsaved = computed(() => (made.value ?? song.value?.finished)?.saved === false)

  const { wrong, isAnyway, start } = createMaking(given, kept, show)
  tellOnReturn(given, kept, isThere)
  openAgain(given, kept)

  // The song of another take is of no use here.
  watch(
    take,
    () => {
      made.value = null
      refused.value = null
      wrong.value = ''
      begin()
    },
    { flush: 'sync' },
  )

  function finish(anyway: boolean) {
    if (anyway) isAnyway.value = true
    if (isWorking.value) return { done: 'finish  making the song' }
    if (isComing.value) return { done: 'finish  your song is on its way' }
    if (fits.value && made.value) {
      adding.open('finished')
      return { done: `finish  ${summed(made.value)}` }
    }
    return start()
  }
  return {
    demo,
    isThere,
    finishAway: finishingAway(given),
    /** Whether a new take would undo something: blocks that you have set, or keep. */
    isTouched: computed(() => rack.value !== null && (isSet(rack.value) || review.held.value.size > 0)),
    /** What has your color. */
    first: computed(() => (isThere.value ? FIRST : 'match')),
    ...createSaving(given, kept),
    isUnsaved,
    /** Whether a new take can be listened to at once: no finished song and nothing that you have set would be lost. */
    isFree: computed(() => isThere.value && !isUnsaved.value && (rack.value === null || (!isSet(rack.value) && review.held.value.size === 0))),
    /** Whether the pane has something to say: about a song, or why there is none. */
    hasPane,
    title: computed(() => (refused.value ? 'not finished' : 'finished')),
    isWorking,
    isComing,
    /** Whether the button has to wait for meek. */
    isWaiting: computed(() => isWorking.value || isComing.value),
    fits,
    made,
    about,
    refused,
    apart: computed(() => (rack.value ? apartIn(rack.value, review.held.value) : [])),
    evened: computed(() => (rack.value ? evenedOf(rack.value) : [])),
    wrong,
    finish,
  }
}
export type Finishing = ReturnType<typeof createFinishing>

/** What can come after `finish`. */
const isKnown = (value: string) => value === '' || value === 'anyway'

/** What the last line can do about the finished song. */
export function finishCommands(page: Page): Command[] {
  const { finishing, adding, opened, view } = page
  function needs(): string | undefined {
    if (finishing.demo !== undefined) return finishing.demo
    return firstForBlocks(page) ?? (finishing.isThere.value ? undefined : 'this meek is too old for it. get the newest one')
  }
  /** What stands in the way of a new song. */
  const needsVocal = () => needs() ?? (view.value.kind === 'song' && view.value.song.check?.source === 'mix' ? 'drop your vocal alone' : undefined)
  /** The form for a new song says by itself what is missing in it. */
  const needsFirst = () => (adding.isForm.value ? finishing.demo : needsVocal())
  /** Why there is no song to save or to read about. */
  const needsSong = () => {
    if (finishing.isComing.value) return 'wait until your song is here'
    return needs() ?? (finishing.isWorking.value ? 'wait until the song is made' : 'type finish first')
  }
  const rack = () => (opened.value.kind === 'ready' ? opened.value.rack : null)
  return [
    {
      verb: 'finish',
      takes: 'anyway',
      alone: 'make the song: your voice on the off-vocal, as close to the original as meek gets it',
      about: 'also from files that look wrong',
      isStep: () => true,
      ahead(value) {
        const now = rack()
        // What the page refuses by itself leaves everything as it is.
        if (adding.isForm.value || !now?.matching.value || !isKnown(value) || needsFirst() !== undefined) return
        // A match ends here, whatever meek answers. A block that turns gets there first, so that no knob is left halfway.
        now.finish()
        now.stop()
      },
      needs: needsFirst,
      run(value) {
        if (!isKnown(value)) return 'nothing or anyway comes after it'
        return adding.isForm.value ? finishNew(page, value === 'anyway') : finishing.finish(value === 'anyway')
      },
    },
    {
      verb: 'finished',
      about: 'the finished song, and what meek can’t change about it',
      needs: () => (finishing.hasPane.value ? undefined : needsSong()),
      run: () => adding.open('finished'),
    },
    {
      verb: 'save',
      about: 'save the finished song',
      needs: () => (finishing.fits.value ? undefined : needsSong()),
      run: finishing.save,
    },
  ]
}
