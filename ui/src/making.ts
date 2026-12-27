/** From the files of the form to an open song. What comes after that, `finish` or the blocks, is in covering.ts. */
import { type Ref, computed, nextTick, shallowRef, watch } from 'vue'
import type { Adding, End, Given, Place } from './adding'
import type { Doing, Form } from './left'
import type { Song, Source } from './types'
import type { TrayState } from './tray'

/** Waits until something is so. */
export function until(isSo: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const stop = watch(isSo, (now) => {
      if (!now) return
      resolve()
      // It may be so at once, before there is anything to stop.
      void nextTick(() => stop())
    }, { immediate: true })
  })
}

type Vocals = { source: Ref<Source>; hold: (file: File) => void; start: () => Promise<void> }

/** A song that was made. With `isOpen` it is the one on the page. */
export type Made = { song: Song; isOpen: boolean }
type How = { anyway?: boolean; isUnsung?: boolean; isFinishing?: boolean }

/** From the files of the form to an open song. */
function createMaking({ session, goTo }: Pick<Given, 'session' | 'goTo'>, { opened, isForm }: Pick<Place, 'opened' | 'isForm'>, { tray, tell }: { tray: TrayState; tell: (end: End) => void }) {
  const { selected, view, refreshList, apply } = session
  /** What is being made, from the press until all of it is there. */
  const doing = shallowRef<Doing | null>(null)
  /** The form stays until then: its files are what you see. Whoever leaves it has left. */
  const isMaking = computed(() => doing.value !== null && isForm.value)

  /** Waits until this song is open, and says whether it is. */
  async function isOpen(name: string) {
    let wasHere = false
    await until(() => {
      wasHere ||= selected.value === name
      return wasHere && (selected.value !== name || view.value.kind !== 'loading')
    })
    return view.value.kind === 'song' && view.value.song.name === name
  }
  /** Opens it, unless you have gone elsewhere meanwhile. */
  async function openNew(song: Song): Promise<Made> {
    const { name } = song
    if (!isForm.value) tell({ pane: 'new', name })
    else if (selected.value !== name) goTo(name)
    return { song, isOpen: (isForm.value || selected.value === name) && (await isOpen(name)) }
  }
  /** Makes the song and opens it. Null if there is none, and then its files are still there, with what is wrong. */
  async function make({ isFinishing = false, ...how }: How = {}): Promise<Made | null> {
    // An empty page would close the form by itself once there is a song.
    opened.value = 'new'
    doing.value = { name: tray.title.value, anyway: how.anyway === true, isFinishing }
    const song = await tray.make(how)
    if (song) apply(song)
    // Also without a take, the song may be there.
    await refreshList().catch(() => undefined)
    if (song) return openNew(song)
    if (!isForm.value) tell({ pane: 'form', name: doing.value.name, wrong: tray.failed.value?.why })
    doing.value = null
    return null
  }
  /** All of it is there, and this is what comes after the form. */
  function settle(to: Adding | null) {
    if (isForm.value) opened.value = to
    doing.value = null
    tray.clear()
  }
  return { doing, isMaking, make, settle, isOpen }
}
type Making = ReturnType<typeof createMaking>

/** The page was loaded anew while a song was being made. The answer about its files only comes once that is done. */
function resuming({ session: { songs, view, refreshList }, goTo }: Pick<Given, 'session' | 'goTo'>, { opened }: Pick<Place, 'opened'>, tray: TrayState, { doing, isOpen }: Making) {
  return async function resume(was: Doing): Promise<Made | null> {
    opened.value = 'new'
    doing.value = was
    await tray.look()
    await refreshList().catch(() => undefined)
    if (tray.failed.value === null && tray.now.value.files.length === 0 && songs.value.some(({ name }) => name === was.name)) {
      goTo(was.name)
      await isOpen(was.name)
      if (view.value.kind === 'song' && view.value.song.name === was.name) return { song: view.value.song, isOpen: true }
    }
    doing.value = null
    return null
  }
}

/** Your whole mix has the music in it, so no song can be finished of it. It is held against the original in the song's own place. Answers why not. */
async function checkMix(tray: TrayState, { make, settle }: Making, { source, hold, start }: Vocals): Promise<string | undefined> {
  const yours = tray.at('you')
  if (!yours) return undefined
  const mix = tray.fileAt(yours.n)
  const made = await make({ isUnsung: true })
  if (!made) return tray.failed.value?.why
  settle('vocal')
  // After a reload the page has no files any more, and you pick it once more.
  if (!made.isOpen) return undefined
  source.value = 'mix'
  if (mix) {
    hold(mix)
    void start()
  }
  return undefined
}

/** The form for a new song: whether files wait there, and what is made of them. */
export function createForm(given: Given, place: Place, { tray, tell }: { tray: TrayState; tell: (end: End) => void }) {
  const { isForm } = place
  const making = createMaking(given, place, { tray, tell })
  const { doing, isMaking, make, settle } = making
  watch(
    isForm,
    (now, was) => {
      if (given.demo !== undefined) return
      // Files may wait there from before the page was loaded anew.
      if (now && tray.now.value.id === '') void tray.look()
      if (was === true && !now && doing.value === null) tray.close()
    },
    { immediate: true },
  )
  /** What it is at, to go on with that after a reload. */
  function atForm(): Form | null {
    if (doing.value) return doing.value
    return isForm.value && tray.now.value.files.length > 0 ? 'open' : null
  }
  return { doing, isMaking, make, settle, atForm, resume: resuming(given, place, tray, making), checkNew: (vocals: Vocals) => checkMix(tray, making, vocals) }
}

/** `swap` is for the files of the form while that is open, and otherwise for those of the song. */
export function swapping(tray: TrayState, { isForm, demo }: { isForm: Readonly<Ref<boolean>>; demo: string | undefined }, song: { noSwap: Readonly<Ref<string | undefined>>; swap: () => Promise<string | null> }) {
  const notYet = () => {
    if (tray.busy.value) return 'wait until meek has listened'
    return tray.at('original') && tray.at('off-vocal') ? undefined : 'pick the original and the off-vocal first'
  }
  async function swap() {
    await tray.swap()
    return `swap  ${tray.now.value.says}`
  }
  return {
    noSwap: computed(() => (isForm.value ? (demo ?? notYet()) : song.noSwap.value)),
    swap: () => (isForm.value ? swap() : song.swap()),
  }
}

