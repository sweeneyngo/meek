import { afterEach, describe, expect, it, vi } from 'vitest'
import { api as server } from './api'
import { createSession } from './session'
import { type Deferred, deferred, song as blank, tick } from './fixtures'
import type { Song } from './types'

const song = (name: string, time: string): Song => blank(name, { check: { time, input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } })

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

afterEach(() => void vi.unstubAllGlobals())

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

  it('says what to add again when the song that is opened is damaged', async () => {
    const body = { error: "'A' is damaged (reference.json: EOF)", damaged: { what: 'song', why: "'A' is damaged (reference.json: EOF)" } }
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status: 422 }))
    const session = createSession(server, { load: () => undefined })
    await session.open('A')
    expect(session.view.value).toEqual({ kind: 'failed', message: 'This song is damaged. Add it again under the same name, with its original and off-vocal.' })
  })

  it('says to drop the file again when an upload gets no answer, and keeps which file a refusal is about', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('reset')))
    await expect(server.upload('A', 'yours', file)).rejects.toThrow("meek doesn't answer. Is it still running? Drop the file again.")
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'no', file: 'inst' }), { status: 422 }))
    await expect(server.reference('A', { sections: '' })).rejects.toMatchObject({ file: 'inst' })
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
