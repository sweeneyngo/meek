import type { Question } from './rig'
import type { Call, Reply } from './rig.worker'
import type { Report, Room, Settings, Unit } from './types'

/** Your vocal through some settings, measured. Curves are in dB per 10 ms frame, `gain` is per millisecond. */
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
  recipe: () => Promise<Settings>
  solve: (settings: Settings, unit: Unit) => Promise<Settings>
  /** `whole` leaves out what only one part of the song has, which takes the longest. */
  play: (settings: Settings, whole?: boolean) => Promise<Played>
  impulse: (room: Room) => Promise<Impulse>
  close: () => void
}

type Waiting = { resolve: (r: Answered) => void; reject: (e: Error) => void }
type Answered = { value: unknown; floats: Float32Array<ArrayBuffer> }

const settings = ({ value }: Answered) => value as Settings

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

  const send = (body: { open: ArrayBuffer } | { question: Question }) =>
    new Promise<Answered>((resolve, reject) => {
      const id = ++last
      waiting.set(id, { resolve, reject })
      worker.postMessage({ id, ...body } satisfies Call)
    })
  const ask = (question: Question) => send({ question })

  return {
    open: async (rig) => (await send({ open: rig })).floats,
    recipe: async () => settings(await ask({ ask: 'recipe' })),
    solve: async (s, unit) => settings(await ask({ ask: 'solve', settings: s, unit })),
    play: async (s, whole = false) => {
      const { value, floats } = await ask({ ask: 'play', settings: s, whole })
      const { report, tone, frames } = value as { report: Report; tone: Played['tone']; frames: number }
      // The first of the three curves is for the guides.
      const ms = floats.length - 3 * frames
      const curve = (i: number) => floats.subarray(ms + i * frames, ms + (i + 1) * frames)
      return { report, tone, gain: floats.subarray(0, ms), heard: curve(1), cut: curve(2) }
    },
    impulse: async (room) => {
      const { floats } = await ask({ ask: 'impulse', room })
      const half = floats.length / 2
      return [floats.subarray(0, half), floats.subarray(half)]
    },
    close: () => {
      worker.terminate()
      waiting.clear()
    },
  }
}
