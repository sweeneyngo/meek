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
  function follow() {
    const name = named() ?? songs.value[0]?.name ?? null
    // Another song may be the first one by the time someone comes back to this address.
    if (name !== null && named() === null) history.replaceState(history.state, '', addressOf(name))
    void open(name)
  }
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

/** Goes to a song. The one that is open stays as it is. One that failed is asked for again, also when its address is there already and doesn't change. */
export function goToSong(name: string, { selected, view, open }: Pick<ReturnType<typeof createSession>, 'selected' | 'view' | 'open'>) {
  if (name === selected.value && view.value.kind !== 'failed') return
  if (location.hash === addressOf(name)) void open(name)
  else location.hash = addressOf(name)
}
