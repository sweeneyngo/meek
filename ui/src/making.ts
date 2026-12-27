/** From the files of the form to an open song. What comes after that, `finish` or the blocks, is in covering.ts. */
import { type Ref, computed, nextTick, ref, watch } from 'vue'
import type { Adding, End, Given, Place } from './adding'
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

/** From the files of the form to an open song. */
export function createMaking({ session, goTo }: Pick<Given, 'session' | 'goTo'>, { opened, isForm }: Pick<Place, 'opened' | 'isForm'>, { tray, tell }: { tray: TrayState; tell: (end: End) => void }) {
  const { selected, view, refreshList, apply } = session
  /** From the press until the song is there, the form stays: its files are what you see until then. */
  const isMaking = ref(false)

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
  async function openNew({ name }: Song): Promise<boolean> {
    if (!isForm.value) {
      tell({ pane: 'new', name })
      return false
    }
    if (selected.value !== name) goTo(name)
    return isOpen(name)
  }
  /** Makes the song and opens it, and says its name. Null if there is none, or if you have gone elsewhere meanwhile. */
  async function make(anyway = false): Promise<string | null> {
    // An empty page would close the form by itself once there is a song.
    opened.value = 'new'
    isMaking.value = true
    const called = tray.title.value
    const song = await tray.make(anyway)
    if (song) apply(song)
    // Also without a take, the song may be there.
    await refreshList().catch(() => undefined)
    if (song === null) {
      if (!isForm.value) tell({ pane: 'form', name: called, wrong: tray.failed.value?.why })
    } else if (await openNew(song)) return song.name
    settle(null, song === null)
    return null
  }
  /** Your whole mix has the music in it, so no song can be finished of it. It is held against the original in the song's own place. */
  async function checkMix({ source, hold, start }: Vocals) {
    const yours = tray.at('you')
    if (!yours) return
    const mix = tray.fileAt(yours.n)
    if (yours.is === 'you') await tray.leave(yours.n)
    if ((await make()) === null) return
    settle('vocal')
    source.value = 'mix'
    // After a reload the page has no files any more, and you pick it once more.
    if (!mix) return
    hold(mix)
    void start()
  }
  /** What comes after the form. With `stays`, no song was made of its files, and they are still there. */
  function settle(to: Adding | null, stays = false) {
    isMaking.value = false
    if (stays) return
    if (isForm.value) opened.value = to
    tray.clear()
  }
  return { isMaking, make, checkMix, settle }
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

