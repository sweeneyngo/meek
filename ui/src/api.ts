import { fileExt } from './format'
import type { AudioName, Bin, Damaged, Doubt, Finished, Is, Say, Song, SongSummary, Source, Tray, Wanted } from './types'

export type Role = 'full' | 'inst' | 'stem' | 'yours'

/** What the server said no to. `file` is the upload it is about, `damaged` what it can't read, `says` why no song was made of the files, `kind` which of them are wrong, and `n` the place of a file that waits for its song. */
export class Refused extends Error {
  readonly file: Role | undefined
  readonly damaged: Damaged | undefined
  readonly says: readonly Say[] | undefined
  readonly kind: Doubt['kind'] | undefined
  readonly n: number | undefined
  /** Under which number the server says no. */
  readonly status: number | undefined

  constructor(message: string, about: { file?: Role | null; damaged?: Damaged | null; says?: readonly Say[]; kind?: Doubt['kind']; n?: number; status?: number } = {}) {
    super(message)
    this.file = about.file ?? undefined
    this.damaged = about.damaged ?? undefined
    this.says = about.says
    this.kind = about.kind
    this.n = about.n
    this.status = about.status
  }
}

const enc = encodeURIComponent

export async function ask(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init)
  } catch (cause) {
    throw new Error("meek doesn't answer. Is it still running?", { cause })
  }
}

/** An answer that is no refusal. Of one that is, only what it says is left. */
async function answered(path: string, init?: RequestInit): Promise<Response> {
  const res = await ask(path, init)
  if (res.ok) return res
  const body: unknown = await res.json().catch(() => null)
  const said = (body !== null && typeof body === 'object' ? body : {}) as { error?: unknown; file?: Role | null; damaged?: Damaged; says?: Say[]; kind?: Doubt['kind']; n?: number }
  throw new Refused(said.error === undefined ? `${res.status} ${res.statusText}` : String(said.error), { ...said, status: res.status })
}

const call = async <T>(path: string, init?: RequestInit) => (await (await answered(path, init)).json().catch(() => null)) as T

async function bytes(path: string): Promise<ArrayBuffer> {
  const res = await ask(path)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.arrayBuffer()
}

const post = (body: object): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** A song of four minutes takes about two seconds, and may have to wait until meek has listened to another one. After this long, in ms, nothing will come. */
const LONGEST = 120000

/** The finished song as a file. It is read once, to play it and to save it. It is gone when another window has finished one meanwhile, and the server says what to do then. */
async function finished(name: string, id: string): Promise<Blob> {
  const res = await answered(`/api/songs/${enc(name)}/finished?id=${enc(id)}`, { signal: AbortSignal.timeout(LONGEST) })
  const file = await res.blob().catch(() => null)
  if (!file) throw new Error('The finished song didn’t get here. Press finish once more.')
  return file
}

const local = {
  songs: () => call<{ songs: SongSummary[]; house: number } & Partial<Bin>>('/api/songs'),
  song: (name: string) => call<Song>(`/api/songs/${enc(name)}`),
  upload: (name: string, role: Role, file: File) =>
    call<{ bytes: number }>(`/api/songs/${enc(name)}/files/${role}?ext=${fileExt(file.name)}&name=${enc(file.name)}`, { method: 'PUT', body: file }).catch((e: unknown) => {
      // An upload that breaks off gets no answer, so the server's own words for it never arrive.
      if (e instanceof Refused || !(e instanceof Error)) throw e
      throw new Error(`${e.message} Drop the file again.`, { cause: e })
    }),
  /** With `sent`, the song keeps its other files and its vocal, and with `swap` it has its two the other way round. */
  reference: (name: string, how: { sections: string; sent?: readonly Role[]; swap?: boolean }) => call<Song>(`/api/songs/${enc(name)}/reference`, post(how)),
  /** The files of a new song that wait for it, each at a place from 1 to 4. */
  tray: () =>
    call<Tray>('/api/new/look', { method: 'POST' }).catch((e: unknown) => {
      throw e instanceof Refused && e.status === 404 ? new Error('this page is newer than the meek behind it. stop meek and start it again', { cause: e }) : e
    }),
  /** Only the original and the off-vocal of this song, for one more take of it. */
  again: (song: string) => call<Tray>('/api/new/again', post({ song })),
  hold: (n: number, file: File) => call<Tray>(`/api/new/${n}?name=${enc(file.name)}`, { method: 'PUT', body: file }),
  /** What you say one of them is. The one that had that place gets the place of this one. With nothing, meek tells all of them by itself again. */
  say: (n: number, is: Is | null) => call<Tray>(`/api/new/${n}`, post({ is })),
  leave: (n: number) => call<Tray>(`/api/new/${n}`, { method: 'DELETE' }),
  empty: () => call<Tray>('/api/new', { method: 'DELETE' }),
  /** Makes the song of them, and a take if your voice is there and it isn't `unsung`. With `own` it is another song, also if one has the same files. */
  make: (how: { id: string; name: string; sections: string; anyway: boolean; own: boolean; unsung: boolean }) => call<Song>('/api/new', post(how)),
  /** Goes on with a song's files, whatever meek thinks of them. */
  anyway: (name: string) => call<Song>(`/api/songs/${enc(name)}/anyway`, { method: 'POST' }),
  check: (name: string, source: Source) => call<Song>(`/api/songs/${enc(name)}/check`, post({ source })),
  rename: (name: string, to: string) => call<{ name: string }>(`/api/songs/${enc(name)}/name`, post({ to })),
  parts: (name: string, sections: string) => call<Song>(`/api/songs/${enc(name)}/parts`, post({ sections })),
  remove: (name: string) => call<{ name: string }>(`/api/songs/${enc(name)}`, { method: 'DELETE' }),
  restore: (name: string, at?: number) => call<{ name: string }>(`/api/deleted/${enc(name)}/restore`, post({ at })),
  rig: (song: Song) => bytes(`/api/songs/${enc(song.name)}/rig`),
  finish: (name: string, wanted: Wanted) => call<Finished>(`/api/songs/${enc(name)}/finish`, { ...post(wanted), signal: AbortSignal.timeout(LONGEST) }),
  finished,
  saved: (name: string, { take, id }: { take: string; id: string }) => call<{ name: string }>(`/api/songs/${enc(name)}/saved`, post({ take, id })),
  audio: (song: Song, which: AudioName) => `/api/songs/${enc(song.name)}/audio/${which}?v=${enc(song.check?.time ?? '')}`,
}

/** What meek is, and how to get it. */
export const GUIDE = 'https://github.com/sweeneyngo/meek#readme'
export const DEMO_ONLY = 'The demo is read-only. Run meek on your computer to measure your own songs.'
const demoFile = (name: string) => `${import.meta.env.BASE_URL}demo/${name}`
const refuse = () => Promise.reject<never>(new Error(DEMO_ONLY))

const demo: typeof local = {
  // It can finish none, so it doesn't say that one isn't.
  songs: async () => {
    const all = await call<Awaited<ReturnType<typeof local.songs>>>(demoFile('songs.json'))
    return { ...all, songs: all.songs.map((one) => ({ ...one, source: null })) }
  },
  // Its one take never became a song, and is still the first.
  song: async () => {
    const { numbered: _, ...song } = await call<Song>(demoFile('song.json'))
    return song
  },
  upload: refuse,
  reference: refuse,
  tray: refuse,
  again: refuse,
  hold: refuse,
  say: refuse,
  leave: refuse,
  empty: refuse,
  make: refuse,
  anyway: refuse,
  check: refuse,
  rename: refuse,
  parts: refuse,
  remove: refuse,
  restore: refuse,
  finish: refuse,
  finished: refuse,
  saved: refuse,
  rig: () => bytes(demoFile('rig.bin')),
  audio: (_song, which) => demoFile(`${which}.mp3`),
}

export const readOnly = import.meta.env.VITE_DEMO === '1'
export const api = readOnly ? demo : local
