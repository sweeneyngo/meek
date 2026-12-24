import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BYPASS } from './desk'
import { loadRig } from './rig'

const wasm = new Uint8Array(readFileSync(new URL('./meek.wasm', import.meta.url))).buffer

describe("meek's rules in the browser", () => {
  it('makes a room that is as loud as what goes in, less what its cuts take off, and different in each ear', async () => {
    const { floats } = (await loadRig(wasm)).ask({ ask: 'impulse', room: { decay: 1, send: -10, high_cut: 1e6, low_cut: 1, width: 1 } })
    const half = floats.length / 2
    const [left, right] = [floats.subarray(0, half), floats.subarray(half)]
    const energy = (x: Float32Array) => x.reduce((sum, v) => sum + v * v, 0)
    expect(half / 48000, 'long enough to fade out').toBeGreaterThan(1)
    expect((energy(left) + energy(right)) / 2).toBeCloseTo(1, 1)
    expect(left).not.toEqual(right)
  })

  it('says what is wrong with a file or a question', async () => {
    const rig = await loadRig(wasm)
    expect(() => rig.ask({ ask: 'play', settings: BYPASS })).toThrow('open a rig first')
    expect(() => rig.open(new Uint8Array([1, 2, 3]).buffer)).toThrow('not a meek rig')
  })
})
