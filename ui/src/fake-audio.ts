import { vi } from 'vitest'

/** For tests: a sound card that plays nothing but knows what would be heard. Values change at once. */
class FakeParam {
  /** Another sound sets it, on top of its own value. */
  driven = false
  private readonly first: number
  constructor(public value: number) {
    this.first = value
  }
  setTargetAtTime(v: number) {
    this.value = v
  }
  setValueAtTime(v: number) {
    this.value = v
  }
  linearRampToValueAtTime(v: number) {
    this.value = v
  }
  /** What was planned never happens. */
  cancelScheduledValues() {
    this.value = this.first
  }
}

type Options = { type?: string; frequency?: number; Q?: number; gain?: number; delayTime?: number; buffer?: FakeBuffer; loop?: boolean; loopStart?: number; loopEnd?: number }

export class FakeNode {
  to: (FakeNode | FakeParam)[] = []
  gain: FakeParam
  delayTime: FakeParam
  frequency: FakeParam
  Q: FakeParam
  type: string
  started: { at: number; from: number } | null = null
  stopped = false
  /** How often it was told to stop. */
  stops = 0
  private ended: (() => void)[] = []
  constructor(
    readonly context: FakeContext,
    readonly options: Options = {},
  ) {
    this.gain = new FakeParam(options.gain ?? 1)
    this.delayTime = new FakeParam(options.delayTime ?? 0)
    this.frequency = new FakeParam(options.frequency ?? 350)
    this.Q = new FakeParam(options.Q ?? 1)
    this.type = options.type ?? 'peaking'
    context.nodes.push(this)
  }
  connect(to: FakeNode | FakeParam) {
    if (to instanceof FakeParam) to.driven = true
    this.to.push(to)
    return to
  }
  disconnect(to?: FakeNode) {
    this.to = to ? this.to.filter((t) => t !== to) : []
  }
  start(at: number, from: number) {
    this.started = { at, from }
  }
  stop() {
    this.stops += 1
    if (this.stopped) return
    this.stopped = true
    this.ended.forEach((f) => f())
  }
  addEventListener(_: 'ended', f: () => void) {
    this.ended.push(f)
  }
}

class FakeGain extends FakeNode {}
class FakeSource extends FakeNode {}
class FakeDelay extends FakeNode {}
class FakeFilter extends FakeNode {}
class FakeRoom extends FakeNode {}

export class FakeBuffer {
  readonly length: number
  readonly numberOfChannels: number
  readonly sampleRate: number
  readonly channels: Float32Array[]
  constructor(
    { length, numberOfChannels, sampleRate }: { length: number; numberOfChannels: number; sampleRate: number },
    readonly name = 'made',
  ) {
    this.length = length
    this.numberOfChannels = numberOfChannels
    this.sampleRate = sampleRate
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
  }
  getChannelData(c: number) {
    return this.channels[c] ?? new Float32Array(0)
  }
  copyToChannel(from: Float32Array, c: number, at = 0) {
    this.getChannelData(c).set(from.subarray(0, this.length - at), at)
  }
}

export class FakeContext {
  static all: FakeContext[] = []
  currentTime = 0
  nodes: FakeNode[] = []
  destination = new FakeNode(this)
  constructor() {
    FakeContext.all.push(this)
  }
  resume() {
    return Promise.resolve()
  }
}

/** How loud `node` reaches the speakers, along its loudest way there. A delay feeds itself, so `seen` ends the search. */
export function reach(node: FakeNode | FakeParam, seen: FakeNode[] = []): number {
  if (node instanceof FakeParam || seen.includes(node)) return 0
  if (node === node.context.destination) return 1
  const own = node instanceof FakeGain && !node.gain.driven ? node.gain.value : 1
  return own * Math.max(0, ...node.to.map((next) => reach(next, [...seen, node])))
}

/** The tracks you would hear now. */
export function heard(context: FakeContext | undefined): string[] {
  const sources = context?.nodes.filter((n) => n instanceof FakeSource && n.started !== null && !n.stopped && reach(n) > 0) ?? []
  return sources.map((n) => n.options.buffer?.name ?? '').toSorted()
}

export const starts = (context: FakeContext | undefined, name: string) =>
  context?.nodes.filter((n) => n.options.buffer?.name === name && n.started).map((n) => n.started?.from) ?? []

export const nodesOf = (context: FakeContext | undefined, kind: 'filter' | 'delay' | 'source' | 'room') => {
  const type = { filter: FakeFilter, delay: FakeDelay, source: FakeSource, room: FakeRoom }[kind]
  return context?.nodes.filter((n) => n instanceof type) ?? []
}

const idle = () => undefined

/** Puts the fake in place of the browser's sound. Files are read when `file` answers. */
export function installAudio(seconds: number, file: (url: string) => Promise<string> = async (url) => url.replace(/^.*audio\/(\w+).*$/, '$1')) {
  FakeContext.all = []
  const frames: ((t: number) => void)[] = []
  class Reader {
    decodeAudioData(name: string) {
      if (name === 'not sound') return Promise.reject(new Error('Unable to decode audio data'))
      return Promise.resolve(new FakeBuffer({ length: seconds * 48000, numberOfChannels: 2, sampleRate: 48000 }, name))
    }
  }
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('OfflineAudioContext', Reader)
  vi.stubGlobal('AudioBuffer', FakeBuffer)
  vi.stubGlobal('GainNode', FakeGain)
  vi.stubGlobal('AudioBufferSourceNode', FakeSource)
  vi.stubGlobal('DelayNode', FakeDelay)
  vi.stubGlobal('BiquadFilterNode', FakeFilter)
  vi.stubGlobal('ConvolverNode', FakeRoom)
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.splice(id - 1, 1, idle))
  vi.stubGlobal('fetch', async (url: string) => {
    const name = await file(url)
    return { ok: name !== '', status: name === '' ? 404 : 200, arrayBuffer: () => Promise.resolve(name) }
  })
  return {
    context: () => FakeContext.all.at(-1),
    /** How many callbacks wait for the next frame. */
    waiting: () => frames.filter((f) => f !== idle).length,
    /** Lets the audio clock run on while the page isn't drawn, as in a hidden tab. */
    hide: (by: number) => {
      const context = FakeContext.all.at(-1)
      if (context) context.currentTime += by
    },
    /** Lets the audio clock run on, and the page draw once. */
    run: (by: number) => {
      const context = FakeContext.all.at(-1)
      if (context) context.currentTime += by
      frames.splice(0).forEach((f) => f(performance.now()))
    },
  }
}
