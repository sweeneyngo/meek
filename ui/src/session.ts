import { ref } from 'vue'
import { Refused, type api as realApi } from './api'
import type { Bin, Damaged, Doubt, Song, SongSummary, Source } from './types'

export type View = { kind: 'loading' } | { kind: 'empty' } | { kind: 'song'; song: Song } | { kind: 'failed'; message: string }

export type CheckPhase =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'measuring' }
  | { kind: 'done' }
  | { kind: 'failed'; message: string }

type Api = Pick<typeof realApi, 'songs' | 'song' | 'upload' | 'check'>
type Player = { load: (song: Song | null) => void }

/** What is wrong with a song or its last check, and what to do about it. */
export const wrongWith = ({ what }: Damaged) =>
  what === 'song' ? 'This song is damaged. Add it again under the same name, with its original and off-vocal.' : 'Its last check is damaged. Drop your vocal or your mix again.'

/** What comes of going on with a file that looks wrong. */
export const ANYWAY: Record<Doubt['kind'] | 'piece' | 'you', string> = {
  strangers: 'did you sing over this one? meek can still make the cover on it, and guesses how the singer was mixed',
  swapped: 'only if meek is wrong. if it isn’t, the other singer is in your song too',
  twins: 'only if meek is wrong. if it isn’t, there is no singer to set yours by',
  piece: 'meek can still try, but it only hears how the singer was mixed in this piece',
  you: 'meek can still make the cover. what else is in this file is then in your song twice',
  mixed: 'meek can still make the cover. what else is in this file is then in your song twice',
  nowhere: 'meek can still make the cover, and puts your voice where it fits best',
}
/** What a new take takes the place of. */
export const LOST = {
  song: 'the finished one isn’t saved yet, and this one takes its place',
  blocks: 'your blocks start again from this one',
}

function message(e: unknown) {
  if (e instanceof Refused && e.damaged) return wrongWith(e.damaged)
  return e instanceof Error ? e.message : String(e)
}
export const busy = (p: { kind: string } | undefined) => p?.kind === 'uploading' || p?.kind === 'measuring'

/** The list may be older than the song, which somebody has checked since. It is told, or the song would look like the one that is behind. */
const withCheckOf = (song: Song, all: readonly SongSummary[]) => all.map((one) => (one.name === song.name ? { ...one, checked: song.check?.time ?? null } : one))

export function createSession(api: Api, player: Player) {
  const songs = ref<SongSummary[]>([])
  const selected = ref<string | null>(null)
  const view = ref<View>({ kind: 'loading' })
  const checks = ref<Record<string, CheckPhase>>({})
  const bin = ref<Bin>({ deleted: [], folder: '' })
  let token = 0

  async function refreshList() {
    const { songs: all, deleted = [], folder = '' } = await api.songs()
    songs.value = all
    bin.value = { deleted, folder }
  }

  function show(song: Song) {
    songs.value = withCheckOf(song, songs.value)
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

  /** The open song under another name or with other parts. Its sound is the same, so it plays on. */
  function retell(song: Song) {
    token += 1
    selected.value = song.name
    songs.value = withCheckOf(song, songs.value)
    view.value = { kind: 'song', song }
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

  return { songs, selected, view, checks, bin, refreshList, open, apply, retell, runCheck, fail: (e: unknown) => (view.value = { kind: 'failed', message: message(e) }) }
}
