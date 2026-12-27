import { onBeforeUnmount, onMounted } from 'vue'
import type { createSession } from './session'

/** The song in the address: `#/song/Demo%20song`. */
function named(): string | null {
  const name = /^#\/song\/(.+)$/.exec(location.hash)?.[1]
  return name === undefined ? null : decodeURIComponent(name)
}

export const addressOf = (name: string) => `#/song/${encodeURIComponent(name)}`

type Session = ReturnType<typeof createSession>

/** Writes another song into the address without a new step in the browser's history. */
const write = (name: string | null) => history.replaceState(history.state, '', name === null ? location.pathname : addressOf(name))

/** The song that was open last, for whoever comes back tomorrow without an address. */
const LAST = 'meek song'
function lastOpened(): string | null {
  try {
    return localStorage.getItem(LAST)
  } catch {
    // Some private windows keep nothing.
    return null
  }
}
function keepOpened(name: string) {
  try {
    localStorage.setItem(LAST, name)
  } catch {
    // The same.
  }
}

/** The song in the address, and what has become of songs since it was written there. */
export function createAddress({ songs, selected, view, open }: Pick<Session, 'songs' | 'selected' | 'view' | 'open'>) {
  /** Songs that have another name in this visit, or with `null` are gone. Older steps of the browser's history still have them. */
  const became = new Map<string, string | null>()

  /** The name a song goes by now. One that is in the list is that song, whatever had its name before. */
  function latest(name: string | null) {
    let at = name
    for (let step = 0; step < became.size && at !== null && became.has(at) && !songs.value.some((one) => one.name === at); step++) at = became.get(at) ?? null
    return at
  }

  function firstToOpen(): string | null {
    const last = lastOpened()
    const { name } = songs.value.find((one) => one.name === last) ?? songs.value[0] ?? { name: null }
    return name
  }

  /** Opens the song in the address. Without one, the one that was open last, or else the first. */
  function follow() {
    const name = named()
    const now = latest(name)
    const next = now ?? firstToOpen()
    if (next !== null) keepOpened(next)
    // Another song may be the first one by the time someone comes back to this address.
    if (next !== name) write(next)
    // The open song under its new name stays as it is.
    if (now !== name && next === selected.value && view.value.kind !== 'failed') return
    void open(next)
  }

  /** A song has another name now, or is gone. The address doesn't keep the old one. */
  function moved(from: string, to: string | null) {
    became.set(from, to)
    if (named() === from) write(to)
  }

  return { follow, moved }
}

/** Follows the address now and whenever it changes, so that a link and a reload lead back to the song. */
export function followAddress(session: Session) {
  const { follow, moved } = createAddress(session)
  onMounted(async () => {
    window.addEventListener('hashchange', follow)
    try {
      await session.refreshList()
      follow()
    } catch (e) {
      session.fail(e)
    }
  })
  onBeforeUnmount(() => window.removeEventListener('hashchange', follow))
  return moved
}

/** Whether the open song has another vocal by now than the one on the page, as far as the list knows. */
function isBehind({ songs, selected, view }: Pick<Session, 'songs' | 'selected' | 'view'>): boolean {
  const listed = songs.value.find((one) => one.name === selected.value)
  return view.value.kind === 'song' && listed !== undefined && listed.checked !== (view.value.song.check?.time ?? null)
}

/** Goes to a song. The one that is open stays as it is. One that failed or that has another vocal by now is asked for again, also when its address is there already and doesn't change. */
export function goToSong(name: string, session: Pick<Session, 'songs' | 'selected' | 'view' | 'open'>) {
  const { selected, view, open } = session
  if (name === selected.value && view.value.kind !== 'failed' && !isBehind(session)) return
  if (location.hash === addressOf(name)) void open(name)
  else location.hash = addressOf(name)
}
