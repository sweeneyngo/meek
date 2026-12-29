import { computed, ref } from 'vue'
import { api, ask } from './api'
import type { Impulse } from './brain'
import { BYPASS, type Chain, toSettings } from './chain'
import { type Ear, type Even, type Graph, HEADROOM, type Loop, RATE, type Tracks, curveBuffer, lineUp, position, roomBuffer, wire } from './graph'
import { loudnessOf } from './loudness'
import type { AudioName, Settings, Song } from './types'

const FIRST: AudioName[] = ['original', 'inst', 'vocal']

const AGAIN: Record<AudioName, string> = {
  original: 'The original song',
  inst: 'The off-vocal',
  vocal: 'Your vocal',
  voice: "The original's voice",
}

/** What to do about sound that isn't there or can't be played. */
export const lost = (name: AudioName) => `${AGAIN[name]} can't be played. ${name === 'vocal' ? 'Drop a new render.' : 'Add the song once more.'}`

/** A song measured from files that have since moved can't be heard. One without a vocal yet can. */
export function moved(song: Song): string | null {
  const gone = FIRST.find((name) => !song.audio[name].available && (name !== 'vocal' || song.check !== null))
  return gone ? lost(gone) : null
}

/** The sound of a file. It takes the bytes along, so whoever needs them again keeps a copy. */
export const decoded = (bytes: ArrayBuffer) => new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes)

async function fetchTrack(song: Song, name: AudioName): Promise<AudioBuffer> {
  const res = await ask(api.audio(song, name))
  const read = async () => decoded(await res.arrayBuffer())
  const file = res.ok ? await read().catch(() => null) : null
  if (!file) throw new Error(lost(name))
  return lineUp(file, song.audio[name].offset, song.duration)
}

const AS_IT_IS: Even = { lift: 0, room: 0 }
/** What makes your take as it came, on the off-vocal, as loud as the finished song. Otherwise the louder one seems better, whatever was done to it. */
function evened(tracks: Tracks, done: AudioBuffer): Even {
  const [cover, before] = [loudnessOf([done]), loudnessOf([tracks.inst, tracks.vocal].filter((one) => one !== undefined))]
  const lift = cover.loudness - before.loudness
  if (!Number.isFinite(lift)) return AS_IT_IS
  // Nobody has held its peaks down, so it may be too much for the speakers. Then all of it is turned down, and what you compare stays as loud.
  return { lift, room: Math.min(0, -20 * Math.log10(before.peak * 10 ** (lift / 20) * HEADROOM)) }
}

/** Plays the original and your vocal through its settings side by side, so switching never loses the place. */
export function createSound() {
  const ear = ref<Ear>('you')
  const alone = ref(false)
  const time = ref(0)
  const loop = ref<Loop | null>(null)
  const state = ref<'empty' | 'loading' | 'ready'>('empty')
  const playing = ref(false)
  const error = ref<string | null>(null)
  let context: AudioContext | null = null
  let song: Song | null = null
  let tracks: Tracks = {}
  let loading: Promise<void> = Promise.resolve()
  /** Ends the wait of a song's sound for what was to come before it. */
  let hurry: (() => void) | undefined
  let graph: Graph | null = null
  let started = 0
  let from = 0
  let turn = 0
  let settings: Settings = BYPASS
  let curve: AudioBuffer | null = null
  let room: AudioBuffer | null = null
  /** The finished song, for as long as it is what your blocks are set to. */
  let done: AudioBuffer | null = null
  /** How your take as it came stands beside it, and which two that was found from. It stays when a knob turns, or all of it would get louder. */
  let even: Even = AS_IT_IS
  let evenFor: readonly unknown[] = []
  let frame = 0

  const now = () => (context ? position(from + Math.max(0, context.currentTime - started), loop.value) : time.value)

  function silence() {
    if (!graph) return
    cancelAnimationFrame(frame)
    graph.stop()
    graph = null
  }

  function tick() {
    if (!graph) return
    time.value = now()
    if (song && time.value >= song.duration) {
      pause()
      time.value = 0
      return
    }
    frame = requestAnimationFrame(tick)
  }

  function start() {
    if (!context) return
    silence()
    // It takes a moment, which the sound would begin without.
    findEven()
    from = time.value
    graph = wire(context, tracks, { from, loop: loop.value })
    started = graph.when
    if (curve) graph.curve(curve)
    if (room) graph.room(room)
    graph.set(settings)
    mix()
    tick()
  }

  async function play() {
    if (!song) return
    const mine = ++turn
    playing.value = true
    context ??= new AudioContext({ sampleRate: RATE })
    const awake = context.resume()
    hurry?.()
    await loading
    await awake
    if (mine !== turn) return
    if (state.value === 'ready') start()
    else playing.value = false
  }

  function pause() {
    turn += 1
    playing.value = false
    if (graph) time.value = now()
    silence()
  }

  function seek(t: number) {
    time.value = Math.min(Math.max(0, t), song?.duration ?? 0)
    if (loop.value && (time.value < loop.value[0] || time.value >= loop.value[1])) loop.value = null
    if (graph) start()
  }

  function repeat(part: Loop | null) {
    if (graph) time.value = now()
    loop.value = part
    if (part && (time.value < part[0] || time.value >= part[1])) time.value = part[0]
    if (graph) start()
  }

  /** Reads some of the song's sound. A song picked meanwhile makes this one's answer worthless. */
  async function fetchAll(of: Song, names: AudioName[]) {
    const wanted = names.filter((name) => of.audio[name].available && !tracks[name])
    const into = tracks
    await Promise.all(wanted.map(async (name) => (into[name] = await fetchTrack(of, name))))
  }

  /**
   * The sound of a song is three files. `first` is what you see of it before you hear it, and they share the line, so the
   * sound is only asked for once that has come. Whoever presses play is waiting for the sound, so then it waits no more.
   */
  function load(next: Song | null, first?: Promise<unknown>) {
    pause()
    song = next
    tracks = {}
    settings = BYPASS
    curve = null
    room = null
    done = null
    even = AS_IT_IS
    evenFor = []
    if (ear.value === 'before') ear.value = 'you'
    loop.value = null
    error.value = null
    time.value = 0
    state.value = next ? 'loading' : 'empty'
    if (!next) return
    const pressed = new Promise<void>((go) => (hurry = go))
    loading = Promise.race([first, pressed])
      .catch(() => undefined)
      .then(() => (song === next ? fetchAll(next, FIRST) : undefined))
      .then(() => {
        if (song === next) state.value = 'ready'
      })
      .catch((e: unknown) => {
        if (song !== next) return
        state.value = 'empty'
        fail(e)
      })
  }

  /** The same song told anew, under another name or with other parts. */
  function retell(next: Song) {
    if (state.value === 'ready') song = next
    else {
      const [kept, heard] = [done, ear.value]
      load(next)
      done = kept
      ear.value = heard
    }
  }

  /** The same take, whose sound is new because meek has listened to it once more. The old one plays until the new one is here. */
  async function renew(next: Song) {
    const isHere = state.value === 'ready'
    retell(next)
    if (!isHere) return
    try {
      const vocal = await fetchTrack(next, 'vocal')
      if (song !== next) return
      tracks.vocal = vocal
      if (!graph) return
      time.value = now()
      start()
    } catch (e) {
      if (song === next) fail(e)
    }
  }

  function fail(e: unknown) {
    pause()
    error.value = e instanceof Error ? e.message : String(e)
  }

  /** Only found out once something plays: it takes a moment, and needs the sound of both. */
  function findEven() {
    if (done === null || !tracks.vocal || (evenFor[0] === done && evenFor[1] === tracks.vocal)) return
    evenFor = [done, tracks.vocal]
    even = evened(tracks, done)
  }

  function mix() {
    if (graph) findEven()
    graph?.finished(done)
    graph?.even(even)
    graph?.mix(ear.value, alone.value)
  }

  /** The finished song takes the place of your vocal and the music, or with nothing they are back. The song plays on. */
  function finished(file: AudioBuffer | null) {
    done = file
    mix()
  }

  /** The original's voice alone is only fetched once someone asks for it. */
  async function fetchVoice(of: Song) {
    if (tracks.voice) return
    try {
      await fetchAll(of, ['voice'])
      if (song !== of || !graph) return
      time.value = now()
      start()
    } catch (e) {
      if (song === of) fail(e)
    }
  }

  function solo(on: boolean) {
    alone.value = on
    mix()
    if (on && song) void fetchVoice(song)
  }

  return {
    ear,
    alone,
    time,
    loop,
    playing,
    error,
    loading: computed(() => state.value === 'loading'),
    load,
    retell,
    renew,
    play,
    pause,
    seek,
    repeat,
    solo,
    finished,
    hear: (which: Ear) => {
      ear.value = which
      mix()
    },
    set: (chain: Chain) => {
      settings = toSettings(chain)
      graph?.set(settings)
    },
    curve: (gain: Float32Array) => {
      curve = curveBuffer(gain)
      graph?.curve(curve)
    },
    room: (sides: Impulse) => {
      room = roomBuffer(sides)
      graph?.room(room)
    },
  }
}

export type Sound = ReturnType<typeof createSound>
