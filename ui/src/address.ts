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
