/** Hands the finished song to the browser, and tells meek so, which the list of songs says from then on. */
import { computed } from 'vue'
import type { Given, Kept, Made } from './finishing'

/** The file goes where the browser puts downloads. It may ask first, or be told no, and never says so. */
function download(file: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  // Whoever is asked where it goes takes a while to answer.
  setTimeout(() => URL.revokeObjectURL(link.href), 600000)
}

/** What to save it as: a song that was renamed since has its new name. */
const calledNow = ({ file, song }: Made, name = song) => (file.startsWith(song) ? name + file.slice(song.length) : file)

/** Hands the file out, and what the one button says before and after that. */
export function createSaving({ api, refreshList, hand = download }: Given, { song, made, about, fits, isComing }: Kept) {
  /** The songs that were handed out while meek didn't answer. It hears of them with the next press. */
  const untold = new Set<string>()
  const file = computed(() => (made.value ? calledNow(made.value, song.value?.name) : (about.value?.file ?? '')))
  /** What the one button does. */
  const word = computed(() => (fits.value || isComing.value ? 'save' : 'finish'))
  /** Whether it has been handed out, so that nothing is left to do. */
  const isSaved = computed(() => (isComing.value ? song.value?.finished : made.value)?.saved === true && word.value === 'save')
  function save() {
    const now = made.value
    if (now) hand(now.blob, file.value)
    if (now && (now.saved !== true || untold.delete(now.id))) {
      made.value = { ...now, saved: true }
      // Only the page knows, and the list of songs says it, also tomorrow. An older meek has no use for it.
      void api
        .saved(song.value?.name ?? now.song, now)
        .then(refreshList, () => void untold.add(now.id))
        .catch(() => undefined)
    }
    return { done: `save  in your downloads now: ${file.value}` }
  }
  return { file, isSaved, word, /** And what it says. */ text: computed(() => (isSaved.value ? 'save again' : word.value)), save }
}
