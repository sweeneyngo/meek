import type { CoreChain, Room, Settings, Unit } from './types'

/** The questions `crates/web` answers. One about a `chain` is answered with blocks, and one about `settings` with settings. */
export type Question =
  | { ask: 'recipe'; chain?: CoreChain }
  | { ask: 'solve'; settings: Settings; unit: Unit }
  | { ask: 'solve'; chain: CoreChain; id: number }
  | { ask: 'play'; settings: Settings; whole?: boolean }
  | { ask: 'play'; chain: CoreChain; whole?: boolean }
  | { ask: 'impulse'; room: Room }

export type Answer = { value: unknown; floats: Float32Array<ArrayBuffer> }

type Doors = {
  memory: WebAssembly.Memory
  input: (length: number) => number
  open: () => number
  ask: () => number
  text: () => number
  text_len: () => number
  floats: () => number
  floats_len: () => number
}

/** meek's own rules, compiled for the browser. This is the only place that touches their memory. */
export async function loadRig(wasm: ArrayBuffer) {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const doors = instance.exports as unknown as Doors

  function call(door: 'open' | 'ask', message: Uint8Array): Answer {
    const at = doors.input(message.length)
    new Uint8Array(doors.memory.buffer, at, message.length).set(message)
    const fine = doors[door]() === 1
    const text = new TextDecoder().decode(new Uint8Array(doors.memory.buffer, doors.text(), doors.text_len()))
    if (!fine) throw new Error(text)
    const floats = new Float32Array(doors.memory.buffer, doors.floats(), doors.floats_len()).slice()
    return { value: JSON.parse(text) as unknown, floats }
  }

  return {
    open: (rig: ArrayBuffer) => call('open', new Uint8Array(rig)),
    ask: (question: Question) => call('ask', new TextEncoder().encode(JSON.stringify(question))),
  }
}
