import { shallowRef } from 'vue'
import { type Brain, createBrain } from './brain'
import { type Rack, type Setup, type Sink, isSame, openRack } from './rack'
import type { Song } from './types'
import { createUndo } from './undo'

export type Undo = ReturnType<typeof createUndo<Setup>>
export type Opened = { kind: 'none' } | { kind: 'opening' } | { kind: 'ready'; rack: Rack; undo: Undo } | { kind: 'failed' }

/** A way back that can go over to another rack of the same take. */
function wayBack(first: Rack) {
  let rack = first
  const undo = createUndo<Setup>({ now: () => rack.now(), go: (to) => rack.go(to), isSame })
  return { undo, follow: (next: Rack) => void (rack = next) }
}

/** The rack of whichever song is open, with its own way back. The song can be played while it opens. */
export function createRacks(rigOf: (song: Song) => Promise<ArrayBuffer>, sink: Sink, brainOf: () => Brain = createBrain) {
  const opened = shallowRef<Opened>({ kind: 'none' })
  let brain: Brain | null = null
  /** The one that works for the rack on the screen, while another opens to take its place. */
  let older: Brain | null = null
  let way: ReturnType<typeof wayBack> | null = null
  const onScreen = () => (opened.value.kind === 'ready' ? opened.value.rack : null)

  /** Closes the rack on the screen, after the one that takes its place has all that you have turned. */
  function retire(next?: Rack) {
    const was = onScreen()
    if (was && next) {
      next.go(was.now())
      next.show(was.open.value)
    }
    was?.close()
    older?.close()
    older = null
  }

  async function openFor(numbers: Promise<ArrayBuffer>, mine: Brain) {
    const isMine = () => mine === brain
    /** What an older song still has to say is for nobody. */
    const own: Sink = { set: (s) => isMine() && sink.set(s), curve: (gain) => isMine() && sink.curve(gain), room: (sides) => isMine() && sink.room(sides) }
    try {
      const rack = await openRack(mine, own, await numbers)
      if (!isMine()) return
      if (way && onScreen()) way.follow(rack)
      else way = wayBack(rack)
      retire(rack)
      opened.value = { kind: 'ready', rack, undo: way.undo }
    } catch {
      if (!isMine()) return
      retire()
      opened.value = { kind: 'failed' }
    }
  }

  /** Gives the numbers that the rack is made from, which are on their way. */
  function start(song: Song) {
    brain = brainOf()
    const numbers = rigOf(song)
    void openFor(numbers, brain)
    return numbers
  }

  /** Answers when the song's numbers have come or failed, so that what makes no words can wait for them. */
  function load(song: Song | null): Promise<unknown> | undefined {
    retire()
    brain?.close()
    brain = null
    opened.value = { kind: song?.rig === true ? 'opening' : 'none' }
    return song?.rig === true ? start(song) : undefined
  }

  /** The same take read by other parts. The rack on the screen stays until the new one is there. */
  function again(song: Song) {
    if (!onScreen()) return void load(song)
    if (older) brain?.close()
    else older = brain
    start(song)
  }

  return { opened, load, again }
}
