import { shallowRef } from 'vue'
import { type Brain, createBrain } from './brain'
import { type Rack, type Setup, type Sink, isSame, openRack } from './rack'
import type { Song } from './types'
import { createUndo } from './undo'

export type Undo = ReturnType<typeof createUndo<Setup>>
export type Opened = { kind: 'none' } | { kind: 'opening' } | { kind: 'ready'; rack: Rack; undo: Undo } | { kind: 'failed' }

/** The rack of whichever song is open, with its own way back. The song can be played while it opens. */
export function createRacks(rigOf: (song: Song) => Promise<ArrayBuffer>, sink: Sink, brainOf: () => Brain = createBrain) {
  const opened = shallowRef<Opened>({ kind: 'none' })
  let brain: Brain | null = null

  async function openFor(song: Song, mine: Brain) {
    const isMine = () => mine === brain
    /** What an older song still has to say is for nobody. */
    const own: Sink = { set: (s) => isMine() && sink.set(s), curve: (gain) => isMine() && sink.curve(gain), room: (sides) => isMine() && sink.room(sides) }
    try {
      const rack = await openRack(mine, own, await rigOf(song))
      if (isMine()) opened.value = { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }
    } catch {
      if (isMine()) opened.value = { kind: 'failed' }
    }
  }

  function load(song: Song | null) {
    if (opened.value.kind === 'ready') opened.value.rack.close()
    brain?.close()
    brain = null
    opened.value = { kind: song?.rig === true ? 'opening' : 'none' }
    if (song?.rig !== true) return
    brain = brainOf()
    void openFor(song, brain)
  }

  return { opened, load }
}
