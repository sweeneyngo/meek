import { type Block, type Chain, asUsual, fromCore, toCore } from './chain'
import type { Answer, Question } from './rig'
import type { Call, Reply } from './rig.worker'
import type { CoreBlock, CoreChain, Report, Room } from './types'

/** Your vocal through a chain, measured. Curves are in dB per 10 ms frame, `gain` is per millisecond. */
export type Played = {
  report: Report
  tone: { orig: number[]; yours: number[] }
  gain: Float32Array<ArrayBuffer>
  heard: Float32Array
  cut: Float32Array
}

export type Impulse = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]

export type Brain = {
  /** Gives the original voice's loudness in dB per frame. */
  open: (rig: ArrayBuffer) => Promise<Float32Array>
  /** The chain with every block where meek would set it. */
  recipe: (chain: Chain) => Promise<Chain>
  /** One block as it belongs, with the others as they are. Only how it is set is an answer: it comes back on or off as it was asked about. */
  solve: (chain: Chain, id: number) => Promise<Block>
  /** `whole` leaves out what only one part of the song has, which takes the longest. */
  play: (chain: Chain, whole?: boolean) => Promise<Played>
  impulse: (room: Room) => Promise<Impulse>
  close: () => void
}

type Waiting = { resolve: (r: Answer) => void; reject: (e: Error) => void }
/** Where core is asked, and how to be done with it. */
type Core = { send: (body: { open: ArrayBuffer } | { question: Question }) => Promise<Answer>; close: () => void }

const answered = (block: CoreBlock) => asUsual(fromCore(block))
/** What core says, in blocks. */
export function brainWith({ send, close }: Core): Brain {
  const ask = (question: Question) => send({ question })
  return {
    open: async (rig) => (await send({ open: rig })).floats,
    recipe: async (chain) => {
      const { steps, sends, fader } = (await ask({ ask: 'recipe', chain: toCore(chain) })).value as CoreChain
      return [...steps, ...sends, fader].map(answered)
    },
    solve: async (chain, id) => answered((await ask({ ask: 'solve', chain: toCore(chain), id })).value as CoreBlock),
    play: async (chain, whole = false) => {
      const { value, floats } = await ask({ ask: 'play', chain: toCore(chain), whole })
      const { report, tone, frames, comps } = value as { report: Report; tone: Played['tone']; frames: number; comps: number[] }
      // After the gain come your loudness, which is for the guides, and two curves for each compressor. The page shows those of the first.
      const ms = floats.length - (1 + 2 * comps.length) * frames
      const curve = (i: number) => floats.subarray(ms + i * frames, ms + (i + 1) * frames)
      return { report, tone, gain: floats.subarray(0, ms), heard: curve(1), cut: curve(2) }
    },
    impulse: async (room) => {
      const { floats } = await ask({ ask: 'impulse', room })
      const half = floats.length / 2
      return [floats.subarray(0, half), floats.subarray(half)]
    },
    close,
  }
}

/** Asks meek's own rules, on a thread of their own so that a turning knob never waits. */
export function createBrain(): Brain {
  const worker = new Worker(new URL('./rig.worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, Waiting>()
  let last = 0

  function settle({ data }: MessageEvent<Reply>) {
    const asked = waiting.get(data.id)
    waiting.delete(data.id)
    if ('error' in data) asked?.reject(new Error(data.error))
    else asked?.resolve(data)
  }

  function fail(e: ErrorEvent) {
    waiting.forEach((w) => w.reject(new Error(e.message)))
    waiting.clear()
  }

  worker.addEventListener('message', settle)
  worker.addEventListener('error', fail)

  return brainWith({
    send: (body) =>
      new Promise((resolve, reject) => {
        const id = ++last
        waiting.set(id, { resolve, reject })
        worker.postMessage({ id, ...body } satisfies Call)
      }),
    close: () => {
      worker.terminate()
      waiting.clear()
    },
  })
}
