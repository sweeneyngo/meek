import { afterEach, describe, expect, it, vi } from 'vitest'
import { addressOf, createAddress, goToSong } from './address'
import { song, tick } from './fixtures'
import { createSession } from './session'

afterEach(() => void vi.unstubAllGlobals())

const refuse = () => Promise.reject<never>(new Error('not here'))

/** A page whose address leads to a song. Like a browser, it only says that the address changed when it did. */
function page() {
  const asked: string[] = []
  const loaded: (string | null)[] = []
  const damaged = new Set<string>()
  const songOf = async (name: string) => {
    asked.push(name)
    if (damaged.has(name)) throw new Error('its file is damaged')
    return song(name)
  }
  const session = createSession({ songs: refuse, song: songOf, upload: refuse, check: refuse }, { load: (one) => loaded.push(one?.name ?? null) })
  let hash = ''
  vi.stubGlobal('location', {
    get hash() {
      return hash
    },
    set hash(to: string) {
      if (to === hash) return
      hash = to
      void session.open(decodeURIComponent(to.slice('#/song/'.length)))
    },
  })
  /** What the page shows a moment later, and its address. */
  async function goTo(name: string) {
    goToSong(name, session)
    await tick()
    return [session.view.value.kind, session.selected.value, location.hash]
  }
  return { session, asked, loaded, damaged, goTo }
}

describe('going to a song', () => {
  it('leaves the one that is open as it is, also when its address isn’t there', async () => {
    const { session, asked, loaded, goTo } = page()
    await session.open('Night train')
    expect(await goTo('Night train')).toEqual(['song', 'Night train', ''])
    await goTo('スノハレ')
    expect(await goTo('スノハレ')).toEqual(['song', 'スノハレ', addressOf('スノハレ')])
    expect([asked, loaded], 'each is asked for once, and none of them stops').toEqual([['Night train', 'スノハレ'], [null, 'Night train', null, 'スノハレ']])
  })

  it('asks again for one that has another vocal by now', async () => {
    const { session, asked, goTo } = page()
    await session.open('Night train')
    const listed = (checked: string) => (session.songs.value = [{ name: 'Night train', phrases: 1, checked, level: null, fixes: null }])
    listed('v0')
    await goTo('Night train')
    expect(asked.length, 'the list has the same one').toBe(1)
    listed('v1')
    await goTo('Night train')
    expect(asked.length).toBe(2)
    // Checked in a terminal after the page read its list, it is the list that is behind.
    listed('older')
    await session.open('Night train')
    await goTo('Night train')
    expect(asked.length, 'what you set in it would be gone').toBe(3)
  })

  it('waits for one that is still on its way', async () => {
    const { session, asked, goTo } = page()
    void session.open('Night train')
    expect(await goTo('Night train')).toEqual(['song', 'Night train', ''])
    expect(asked).toEqual(['Night train'])
  })

  it('asks again for one that failed', async () => {
    const { session, asked, damaged, goTo } = page()
    damaged.add('Night train').add('スノハレ')
    await session.open('Night train')
    expect(await goTo('スノハレ')).toEqual(['failed', 'スノハレ', addressOf('スノハレ')])
    damaged.clear()
    expect(await goTo('スノハレ'), 'with its address there already').toEqual(['song', 'スノハレ', addressOf('スノハレ')])
    damaged.add('Night train')
    await session.open('Night train')
    damaged.clear()
    expect(await goTo('Night train'), 'and without').toEqual(['song', 'Night train', addressOf('Night train')])
    expect(asked).toEqual(['Night train', 'スノハレ', 'スノハレ', 'Night train', 'Night train'])
  })
})

it('without an address, the song that was open last is there again', async () => {
  const { session } = page()
  const [kept, went]: [Map<string, string>, string[]] = [new Map(), []]
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
  vi.stubGlobal('history', { state: null, replaceState: (_state: null, _title: string, to: string) => void went.push(to) })
  const { follow } = createAddress(session)
  const listed = (...names: string[]) => (session.songs.value = names.map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })))
  listed('harbour', 'moth')
  vi.stubGlobal('location', { pathname: '/', hash: addressOf('moth') })
  follow()
  vi.stubGlobal('location', { pathname: '/', hash: '' })
  follow()
  // It may be gone by then.
  listed('harbour')
  follow()
  expect(went).toEqual([addressOf('moth'), addressOf('harbour')])
})

it('an older step of the history that names a song that moved opens it where it is now', async () => {
  const { session, asked } = page()
  let hash = addressOf('Night train')
  vi.stubGlobal('location', { pathname: '/', get hash() { return hash } })
  vi.stubGlobal('history', { state: null, replaceState: (_state: null, _title: string, to: string) => void (hash = to) })
  const { follow, moved } = createAddress(session)
  await session.open('Night bus')
  session.songs.value = [{ name: 'Night bus', phrases: 1, checked: null, level: null, fixes: null }]
  moved('Night train', 'Night bus')
  expect(hash).toBe(addressOf('Night bus'))
  hash = addressOf('Night train')
  follow()
  await tick()
  expect([hash, session.selected.value, asked]).toEqual([addressOf('Night bus'), 'Night bus', ['Night bus']])
})
