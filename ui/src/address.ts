import { onBeforeUnmount, onMounted } from 'vue'
import type { createSession } from './session'

/** The song in the address: `#/song/Demo%20song`. */
function named(): string | null {
  const name = /^#\/song\/(.+)$/.exec(location.hash)?.[1]
  return name === undefined ? null : decodeURIComponent(name)
}

export const addressOf = (name: string) => `#/song/${encodeURIComponent(name)}`

/** Opens the song in the address, now and whenever that changes, so that a link and a reload lead back to it. Without one, the first song. */
export function followAddress({ songs, refreshList, open, fail }: ReturnType<typeof createSession>) {
  const follow = () => void open(named() ?? songs.value[0]?.name ?? null)
  onMounted(async () => {
    window.addEventListener('hashchange', follow)
    try {
      await refreshList()
      follow()
    } catch (e) {
      fail(e)
    }
  })
  onBeforeUnmount(() => window.removeEventListener('hashchange', follow))
}

/** Writes another song over the one in the address, which is gone or has a new name, so that Back doesn't lead to it. */
export function readdress(name: string | null) {
  history.replaceState(history.state, '', name === null ? location.pathname : addressOf(name))
}

/** Goes to a song. The one that is open stays as it is. One that failed is asked for again, also when its address is there already and doesn't change. */
export function goToSong(name: string, { selected, view, open }: Pick<ReturnType<typeof createSession>, 'selected' | 'view' | 'open'>) {
  if (name === selected.value && view.value.kind !== 'failed') return
  if (location.hash === addressOf(name)) void open(name)
  else location.hash = addressOf(name)
}
