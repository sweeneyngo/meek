import { describe, expect, it } from 'vitest'
import { createSession } from './session'
import type { Song } from './types'

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void }
const deferred = <T>(): Deferred<T> => {
  let resolve: (v: T) => void = () => {}
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

const song = (name: string, version: string): Song => ({
  name,
  duration: 60,
  tempo: 120,
  sections: [],
  phrases: [],
  envelope: { fps: 20, orig: [], yours: null },
  audio: { original: { available: true, offset: 0 }, yours: { available: false, offset: 0 }, inst: { available: true, offset: 0 } },
  check: { time: version, input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 },
  report: null,
})

function harness() {
  const loads: Deferred<Song>[] = []
  const checks: Deferred<Song>[] = []
  const shown: (string | null)[] = []
  const api = {
    songs: async () => ({ songs: [], house: 0 }),
    song: () => {
      const d = deferred<Song>()
      loads.push(d)
      return d.promise
    },
    upload: async () => ({ bytes: 1 }),
    check: () => {
      const d = deferred<Song>()
      checks.push(d)
      return d.promise
    },
  }
  const session = createSession(api, { load: (s) => shown.push(s ? `${s.name}@${s.check?.time}` : null) })
  return { session, loads, checks, shown }
}

const file = new File(['x'], 'x.wav')
const current = (h: ReturnType<typeof harness>) => {
  const v = h.session.view.value
  return v.kind === 'song' ? `${v.song.name}@${v.song.check?.time}` : v.kind
}

describe('session', () => {
  it('stops the old song the moment you pick another', async () => {
    const h = harness()
    void h.session.open('A')
    h.loads[0]?.resolve(song('A', 'v0'))
    await tick()
    void h.session.open('B')
    expect(h.shown.at(-1)).toBe(null)
    expect(current(h)).toBe('loading')
  })

  it("never shows a check's song after you moved to another one", async () => {
    const h = harness()
    void h.session.open('A')
    h.loads[0]?.resolve(song('A', 'v0'))
    await tick()
    void h.session.runCheck('A', file, 'vocal')
    await tick()
    void h.session.open('B')
    h.loads[1]?.resolve(song('B', 'v0'))
    await tick()
    h.checks[0]?.resolve(song('A', 'v1'))
    await tick()
    expect(current(h)).toBe('B@v0')
    expect(h.session.checks.value.A?.kind).toBe('done')
  })

  it('shows the check result even if an older load of the same song lands later', async () => {
    const h = harness()
    void h.session.open('A')
    h.loads[0]?.resolve(song('A', 'v0'))
    await tick()
    void h.session.runCheck('A', file, 'vocal')
    await tick()
    void h.session.open('B')
    void h.session.open('A')
    h.checks[0]?.resolve(song('A', 'v1'))
    await tick()
    h.loads[2]?.resolve(song('A', 'v0'))
    h.loads[1]?.resolve(song('B', 'v0'))
    await tick()
    expect(current(h)).toBe('A@v1')
  })

  it('runs one check per song at a time', async () => {
    const h = harness()
    void h.session.runCheck('A', file, 'vocal')
    await tick()
    void h.session.runCheck('A', file, 'mix')
    await tick()
    expect(h.checks.length).toBe(1)
  })
})
