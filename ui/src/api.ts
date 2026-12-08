import { fileExt } from './format'
import type { AudioName, Song, SongSummary, Source } from './types'

const enc = encodeURIComponent

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const error = body !== null && typeof body === 'object' && 'error' in body ? String(body.error) : `${res.status} ${res.statusText}`
    throw new Error(error)
  }
  return body as T
}

const post = (body: object): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export type Role = 'full' | 'inst' | 'stem' | 'yours'

export const api = {
  songs: () => call<{ songs: SongSummary[]; house: number }>('/api/songs'),
  song: (name: string) => call<Song>(`/api/songs/${enc(name)}`),
  upload: (name: string, role: Role, file: File) =>
    call<{ bytes: number }>(`/api/songs/${enc(name)}/files/${role}?ext=${fileExt(file.name)}`, { method: 'PUT', body: file }),
  reference: (name: string, sections: string) => call<Song>(`/api/songs/${enc(name)}/reference`, post({ sections })),
  check: (name: string, source: Source) => call<Song>(`/api/songs/${enc(name)}/check`, post({ source })),
  audio: (song: Song, which: AudioName) => `/api/songs/${enc(song.name)}/audio/${which}?v=${enc(song.check?.time ?? '')}`,
}
