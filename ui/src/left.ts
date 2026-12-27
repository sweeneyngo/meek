/** The takes you have left with something turned that is in no finished song, by the time of their check and the id of the song. That is gone once you are back, and the page says so, also after a reload and the next day. */
const KEY = 'meek left'
/** Nobody comes back to more of them than that. */
const MOST = 50

function read(): string[] {
  try {
    return (localStorage.getItem(KEY) ?? '').split(' ').filter(Boolean)
  } catch {
    // Some private windows keep nothing.
    return []
  }
}
function write(takes: readonly string[]) {
  try {
    if (takes.length > 0) localStorage.setItem(KEY, takes.slice(-MOST).join(' '))
    else localStorage.removeItem(KEY)
  } catch {
    // The same.
  }
}

const DESK = 'meek at the blocks'
/** The take whose blocks you were at when this window was loaded anew, and only the first time it is asked for. Then a finished song doesn't open over them. */
export function keptDesk(takeNow: () => string | null, page: Pick<Window, 'addEventListener'> = window): (take: string) => boolean {
  let was: string | null = null
  try {
    was = sessionStorage.getItem(DESK)
    sessionStorage.removeItem(DESK)
  } catch {
    // The same.
  }
  page.addEventListener('pagehide', () => {
    const now = takeNow()
    try {
      if (now !== null) sessionStorage.setItem(DESK, now)
    } catch {
      // The same.
    }
  })
  return (take) => {
    const isBack = was === take
    was = null
    return isBack
  }
}

/** Only written down as the page goes: while it is open in another window, nothing is lost there. */
export function keptLeft(page: Pick<Window, 'addEventListener'> = window): Set<string> {
  const left = new Set(read())
  write([])
  page.addEventListener('pagehide', () => write([...new Set([...read(), ...left])]))
  // A page that the browser brings back whole has lost nothing.
  page.addEventListener('pageshow', (e) => e.persisted && write([]))
  return left
}
