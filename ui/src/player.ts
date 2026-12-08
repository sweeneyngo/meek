import { computed, ref } from 'vue'
import { api } from './api'
import type { AudioName, Song } from './types'

export const SOURCES: { name: AudioName; label: string }[] = [
  { name: 'original', label: 'Original' },
  { name: 'yours', label: 'Your mix' },
  { name: 'inst', label: 'Off-vocal' },
]

export function usePlayer() {
  const current = ref<AudioName>('original')
  const state = ref<'paused' | 'starting' | 'playing'>('paused')
  const time = ref(0)
  const error = ref<string | null>(null)
  const loaded = ref<AudioName[]>([])
  let song: Song | null = null
  let tracks: Partial<Record<AudioName, HTMLAudioElement>> = {}
  let frame = 0
  let attempt = 0

  const offset = (name: AudioName) => song?.audio[name].offset ?? 0
  const track = () => tracks[current.value]

  function tick() {
    const a = track()
    if (!a || state.value !== 'playing') return
    time.value = Math.max(0, a.currentTime - offset(current.value))
    frame = requestAnimationFrame(tick)
  }

  function pause() {
    attempt += 1
    track()?.pause()
    state.value = 'paused'
    cancelAnimationFrame(frame)
  }

  async function play() {
    const a = track()
    if (!a) return
    const mine = ++attempt
    state.value = 'starting'
    try {
      await a.play()
    } catch (e) {
      if (mine !== attempt) return
      error.value = e instanceof Error ? e.message : String(e)
      state.value = 'paused'
      return
    }
    if (mine !== attempt) return
    error.value = null
    state.value = 'playing'
    tick()
  }

  function seek(t: number) {
    time.value = Math.min(Math.max(0, t), song?.duration ?? 0)
    const a = track()
    if (a) a.currentTime = Math.max(0, time.value + offset(current.value))
  }

  function load(next: Song | null) {
    pause()
    Object.values(tracks).forEach((a) => a.removeAttribute('src'))
    song = next
    tracks = {}
    for (const { name } of SOURCES) {
      if (!next?.audio[name].available) continue
      const a = new Audio(api.audio(next, name))
      a.preload = 'metadata'
      a.addEventListener('ended', () => {
        if (tracks[name] === a && current.value === name) pause()
      })
      tracks[name] = a
    }
    loaded.value = SOURCES.map((s) => s.name).filter((name) => tracks[name])
    if (!tracks[current.value]) current.value = SOURCES.find((s) => tracks[s.name])?.name ?? 'original'
    error.value = null
    seek(0)
  }

  async function use(name: AudioName) {
    if (name === current.value || !tracks[name]) return
    const was = state.value !== 'paused'
    pause()
    current.value = name
    seek(time.value)
    if (was) await play()
  }

  return {
    current,
    playing: computed(() => state.value !== 'paused'),
    time,
    error,
    has: (name: AudioName) => loaded.value.includes(name),
    load,
    play,
    pause,
    toggle: () => (state.value === 'paused' ? play() : pause()),
    seek,
    use,
    playFrom: (t: number) => {
      seek(t)
      return play()
    },
  }
}

export type Player = ReturnType<typeof usePlayer>
