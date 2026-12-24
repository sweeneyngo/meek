import { ref } from 'vue'
import type { api as realApi } from './api'
import type { Song, SongSummary, Source } from './types'

export type View = { kind: 'loading' } | { kind: 'empty' } | { kind: 'song'; song: Song } | { kind: 'failed'; message: string }

export type CheckPhase =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'measuring' }
  | { kind: 'done' }
  | { kind: 'failed'; message: string }

type Api = Pick<typeof realApi, 'songs' | 'song' | 'upload' | 'check'>
type Player = { load: (song: Song | null) => void }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
export const busy = (p: CheckPhase | undefined) => p?.kind === 'uploading' || p?.kind === 'measuring'

export function createSession(api: Api, player: Player) {
  const songs = ref<SongSummary[]>([])
  const selected = ref<string | null>(null)
  const view = ref<View>({ kind: 'loading' })
  const checks = ref<Record<string, CheckPhase>>({})
  let token = 0

  async function refreshList() {
    songs.value = (await api.songs()).songs
  }

  function show(song: Song) {
    view.value = { kind: 'song', song }
    player.load(song)
  }

  async function open(name: string | null) {
    const mine = ++token
    selected.value = name
    player.load(null)
    if (name === null) {
      view.value = { kind: 'empty' }
      return
    }
    view.value = { kind: 'loading' }
    try {
      const song = await api.song(name)
      if (mine === token) show(song)
    } catch (e) {
      if (mine === token) view.value = { kind: 'failed', message: message(e) }
    }
  }

  function apply(song: Song) {
    if (selected.value !== song.name) return
    token += 1
    show(song)
  }

  async function runCheck(name: string, file: File, source: Source) {
    if (busy(checks.value[name])) return
    try {
      checks.value[name] = { kind: 'uploading' }
      await api.upload(name, 'yours', file)
      checks.value[name] = { kind: 'measuring' }
      const song = await api.check(name, source)
      checks.value[name] = { kind: 'done' }
      apply(song)
      await refreshList()
    } catch (e) {
      checks.value[name] = { kind: 'failed', message: message(e) }
    }
  }

  return { songs, selected, view, checks, refreshList, open, apply, runCheck, fail: (e: unknown) => (view.value = { kind: 'failed', message: message(e) }) }
}
