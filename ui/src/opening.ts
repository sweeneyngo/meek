/** When the finished song opens by itself, and what else goes with its page. */
import { computed, watch } from 'vue'
import type { Given, Kept } from './finishing'

/** The finished song has the whole screen. It opens by itself for the first song of a take, when that is opened again, and whenever there is none. Not while you are busy with something else, and never over blocks that you went on to from it. */
export function createOpening({ adding, sound, isBusy, wasAtBlocks, demo }: Given, { song, about, refused }: Kept) {
  let hasOpened = false
  const isOpen = () => adding.shown.value === 'finished'
  /** The form for a new song makes way for the song it was filled in for. */
  const isFree = () => (adding.shown.value === null || adding.isMaking.value) && !isBusy()
  /** It is what there is to hear now, unless something plays. */
  function hearIt() {
    if (sound.playing.value) return
    sound.hear('you')
    sound.solo(false)
  }
  /** `isSong` is for one that is there, and otherwise it says why there is none. */
  function show(isSong: boolean) {
    if (!isOpen()) {
      if (!isFree() || (isSong && hasOpened)) return
      hearIt()
    }
    hasOpened ||= isSong
    adding.open('finished')
  }
  /** Another take is open, and nothing of the one before is of any use. */
  function begin() {
    hasOpened = false
    if (isOpen()) adding.close()
    const open = song.value
    if (!open?.check || !open.finished || !open.rig || demo !== undefined) return
    if (!wasAtBlocks(open.check.time)) show(true)
    // Whoever is somewhere else then stays there, also with the next one.
    hasOpened = true
  }
  const hasPane = computed(() => about.value !== null || refused.value !== null)
  // Its file may be gone, or its blocks. Then there is nothing to read.
  watch(hasPane, (now) => !now && isOpen() && adding.close())
  // Your take as it came is only there to be held against the song.
  watch(adding.shown, (now, was) => was === 'finished' && now !== was && sound.ear.value === 'before' && sound.hear('you'))
  return { show, begin, hasPane }
}
