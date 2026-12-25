import { fileExt } from './format'
import type { AudioName, Bin, Damaged, Song, SongSummary, Source } from './types'

export type Role = 'full' | 'inst' | 'stem' | 'yours'

/** What the server said no to. `file` is the upload it is about, `damaged` what it can't read. */
export class Refused extends Error {
  readonly file: Role | undefined
  readonly damaged: Damaged | undefined

  constructor(message: string, about: { file?: Role | null; damaged?: Damaged | null } = {}) {
    super(message)
    this.file = about.file ?? undefined
    this.damaged = about.damaged ?? undefined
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

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await ask(path, init)
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const said = (body !== null && typeof body === 'object' ? body : {}) as { error?: unknown; file?: Role | null; damaged?: Damaged }
    throw new Refused(said.error === undefined ? `${res.status} ${res.statusText}` : String(said.error), said)
  }
  return body as T
}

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

const local = {
  songs: () => call<{ songs: SongSummary[]; house: number } & Partial<Bin>>('/api/songs'),
  song: (name: string) => call<Song>(`/api/songs/${enc(name)}`),
  upload: (name: string, role: Role, file: File) =>
    call<{ bytes: number }>(`/api/songs/${enc(name)}/files/${role}?ext=${fileExt(file.name)}`, { method: 'PUT', body: file }).catch((e: unknown) => {
      // An upload that breaks off gets no answer, so the server's own words for it never arrive.
      if (e instanceof Refused || !(e instanceof Error)) throw e
      throw new Error(`${e.message} Drop the file again.`, { cause: e })
    }),
  reference: (name: string, sections: string) => call<Song>(`/api/songs/${enc(name)}/reference`, post({ sections })),
  check: (name: string, source: Source) => call<Song>(`/api/songs/${enc(name)}/check`, post({ source })),
  rename: (name: string, to: string) => call<{ name: string }>(`/api/songs/${enc(name)}/name`, post({ to })),
  parts: (name: string, sections: string) => call<Song>(`/api/songs/${enc(name)}/parts`, post({ sections })),
  remove: (name: string) => call<{ name: string }>(`/api/songs/${enc(name)}`, { method: 'DELETE' }),
  restore: (name: string, at?: number) => call<{ name: string }>(`/api/deleted/${enc(name)}/restore`, post({ at })),
  rig: (song: Song) => bytes(`/api/songs/${enc(song.name)}/rig`),
  audio: (song: Song, which: AudioName) => `/api/songs/${enc(song.name)}/audio/${which}?v=${enc(song.check?.time ?? '')}`,
}

export const DEMO_ONLY = 'The demo is read-only. Run meek on your computer to measure your own songs.'
const demoFile = (name: string) => `${import.meta.env.BASE_URL}demo/${name}`
const refuse = () => Promise.reject<never>(new Error(DEMO_ONLY))

const demo: typeof local = {
  songs: () => call(demoFile('songs.json')),
  song: () => call(demoFile('song.json')),
  upload: refuse,
  reference: refuse,
  check: refuse,
  rename: refuse,
  parts: refuse,
  remove: refuse,
  restore: refuse,
  rig: () => bytes(demoFile('rig.bin')),
  audio: (_song, which) => demoFile(`${which}.mp3`),
}

export const readOnly = import.meta.env.VITE_DEMO === '1'
export const api = readOnly ? demo : local
