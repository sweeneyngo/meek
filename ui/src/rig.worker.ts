import wasm from './meek.wasm?url'
import { loadRig, type Question } from './rig'

export type Call = { id: number; open: ArrayBuffer } | { id: number; question: Question }
export type Reply = { id: number; value: unknown; floats: Float32Array<ArrayBuffer> } | { id: number; error: string }

const rig = fetch(wasm)
  .then((res) => res.arrayBuffer())
  .then(loadRig)

self.addEventListener('message', (e: MessageEvent<Call>) => {
  const call = e.data
  rig
    .then((r) => ('open' in call ? r.open(call.open) : r.ask(call.question)))
    .then(({ value, floats }) => self.postMessage({ id: call.id, value, floats } satisfies Reply, { transfer: [floats.buffer] }))
    .catch((error: unknown) => self.postMessage({ id: call.id, error: error instanceof Error ? error.message : String(error) } satisfies Reply))
})
