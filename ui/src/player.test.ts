import { beforeEach, describe, expect, it } from 'vitest'
import { usePlayer } from './player'
import type { Song } from './types'

type Pending = { resolve: () => void; reject: (e: Error) => void }

class FakeAudio {
  static all: FakeAudio[] = []
  currentTime = 0
  preload = ''
  pending: Pending | null = null
  sounding = false
  plays = 0
  constructor(public src: string) {
    FakeAudio.all.push(this)
  }
  play() {
    this.plays += 1
    return new Promise<void>((resolve, reject) => {
      this.pending = {
        resolve: () => {
          this.sounding = true
          resolve()
        },
        reject,
      }
    })
  }
  pause() {
    this.sounding = false
    this.pending?.reject(new Error('AbortError'))
    this.pending = null
  }
  addEventListener() {}
  removeAttribute() {}
}

const song: Song = {
  name: 'A',
  duration: 60,
  tempo: 120,
  sections: [],
  phrases: [],
  envelope: { fps: 20, orig: [], yours: null },
  audio: { original: { available: true, offset: -0.5 }, yours: { available: true, offset: 0 }, inst: { available: false, offset: 0 } },
  check: null,
  report: null,
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const track = (name: string) => FakeAudio.all.find((a) => a.src.includes(`/audio/${name}`))

beforeEach(() => {
  FakeAudio.all = []
  Object.assign(globalThis, { Audio: FakeAudio, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} })
})

describe('player', () => {
  it('keeps playing when you switch source before the sound starts', async () => {
    const p = usePlayer()
    p.load(song)
    void p.play()
    const switching = p.use('yours')
    await flush()
    track('yours')?.pending?.resolve()
    await switching
    expect(track('yours')?.plays).toBe(1)
    expect(track('yours')?.sounding).toBe(true)
    expect(track('original')?.sounding).toBe(false)
    expect(p.playing.value).toBe(true)
  })

  it('keeps the timeline position across sources, each with its own offset', async () => {
    const p = usePlayer()
    p.load(song)
    p.seek(10)
    expect(track('original')?.currentTime).toBe(9.5)
    await p.use('yours')
    expect(track('yours')?.currentTime).toBe(10)
  })

  it('stays paused when you pause before the sound starts', async () => {
    const p = usePlayer()
    p.load(song)
    const started = p.play()
    p.pause()
    await started
    expect(p.playing.value).toBe(false)
    expect(p.error.value).toBe(null)
  })

  it('unloading stops the sound', async () => {
    const p = usePlayer()
    p.load(song)
    void p.play()
    track('original')?.pending?.resolve()
    await flush()
    p.load(null)
    expect(track('original')?.sounding).toBe(false)
    expect(p.has('original')).toBe(false)
  })
})
