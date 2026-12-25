import { ref, shallowRef } from 'vue'
import type { api as realApi } from './api'
import { type Brain, createBrain } from './brain'
import { type Rack, openRack } from './rack'
import { createSession } from './session'
import { createSound } from './sound'
import type { Song } from './types'

export type RackState = { kind: 'none' } | { kind: 'opening' } | { kind: 'ready'; rack: Rack } | { kind: 'failed'; message: string }

/** One song at a time: its sound, and the rack that changes it. */
export function createStudio(api: Parameters<typeof createSession>[0] & Pick<typeof realApi, 'rig'>, brainOf: () => Brain = createBrain) {
  const sound = createSound()
  const rack = shallowRef<RackState>({ kind: 'none' })
  /** Counts the songs put on the desk, so that nothing of one is left in the next. */
  const taken = ref(0)
  let brain: Brain | null = null

  async function openFor(song: Song, mine: number, asked: Brain) {
    try {
      const opened = await openRack(asked, sound, await api.rig(song))
      if (mine !== taken.value) return
      const [first] = song.phrases
      sound.seek((first?.[0] ?? 0) - 0.5)
      rack.value = { kind: 'ready', rack: opened }
    } catch (e) {
      if (mine === taken.value) rack.value = { kind: 'failed', message: e instanceof Error ? e.message : String(e) }
    }
  }

  function load(song: Song | null) {
    taken.value += 1
    if (rack.value.kind === 'ready') rack.value.rack.close()
    brain?.close()
    brain = null
    sound.load(song?.rig === true ? song : null)
    rack.value = { kind: 'none' }
    if (song?.rig !== true) return
    rack.value = { kind: 'opening' }
    brain = brainOf()
    void openFor(song, taken.value, brain)
  }

  return { sound, rack, taken, session: createSession(api, { load }), close: () => load(null) }
}
