import type { Impulse } from './brain'
import type { AudioName, Band, Settings } from './types'

/** Start and end in seconds. */
export type Loop = [number, number]
export type Tracks = Partial<Record<AudioName, AudioBuffer>>

export type Graph = {
  /** When the sound starts, on the audio clock. */
  when: number
  set: (s: Settings) => void
  curve: (gain: AudioBuffer) => void
  room: (impulse: AudioBuffer) => void
  mix: (ear: 'original' | 'you', alone: boolean) => void
  stop: () => void
}

export const RATE = 48000
/** The slowest rate every browser plays. The gain curve has one value per millisecond. */
const CURVE_RATE = 8000
/** Room for a voice that is still too loud. Every source gets the same. */
const HEADROOM = 0.7
const LEAD = 0.06
const GLIDE = 0.012
const FADE = 0.03
/** How long the sound dips for where a loop goes round, and for how many rounds that is planned ahead. */
const SEAM = 0.006
const ROUNDS = 400
const BANDS = 4
const LONGEST_ECHO = 1.5
const SHAPES = { bell: 'peaking', 'low shelf': 'lowshelf', 'high shelf': 'highshelf' } as const

const amp = (db: number) => 10 ** (db / 20)

/** The browser's bells take a Q where meek's EQ bands have a width in octaves. */
export function bellQ({ freq, bw }: Pick<Band, 'freq' | 'bw'>): number {
  const w = (2 * Math.PI * freq) / RATE
  return 1 / (2 * Math.sinh(((Math.LN2 / 2) * bw * w) / Math.sin(w)))
}

/** Where a song that has run for `t` seconds is, when it goes round a loop. */
export function position(t: number, loop: Loop | null): number {
  if (!loop || t < loop[1]) return t
  return loop[0] + ((t - loop[0]) % (loop[1] - loop[0]))
}

/** The file moved so that it starts where the song does: `offset` is how far into the file that is. */
export function lineUp(file: AudioBuffer, offset: number, seconds: number): AudioBuffer {
  const length = Math.round(seconds * RATE)
  const skip = Math.round(offset * RATE)
  if (skip === 0 && file.length === length) return file
  const out = new AudioBuffer({ length, numberOfChannels: file.numberOfChannels, sampleRate: RATE })
  for (let c = 0; c < file.numberOfChannels; c++) {
    out.copyToChannel(file.getChannelData(c).subarray(Math.max(0, skip)), c, Math.max(0, -skip))
  }
  return out
}

/** One value per millisecond, joined up into something smooth enough to multiply sound with. */
export function curveBuffer(gain: Float32Array): AudioBuffer {
  const per = CURVE_RATE / 1000
  const out = new AudioBuffer({ length: Math.max(1, gain.length * per), numberOfChannels: 1, sampleRate: CURVE_RATE })
  const data = out.getChannelData(0)
  for (let j = 0; j < gain.length; j++) {
    const a = gain[j] ?? 1
    const b = gain[j + 1] ?? a
    for (let i = 0; i < per; i++) data[j * per + i] = a + ((b - a) * i) / per
  }
  return out
}

export function roomBuffer(sides: Impulse): AudioBuffer {
  const out = new AudioBuffer({ length: sides[0].length, numberOfChannels: 2, sampleRate: RATE })
  sides.forEach((side, c) => out.copyToChannel(side, c))
  return out
}

type Part = { out: GainNode; end: (at: number) => void }

/** Fades `next` in as the one before it goes out. */
function swap(old: Part | null, next: Part, at: number): Part {
  if (!old) return next
  next.out.gain.setValueAtTime(0, at)
  next.out.gain.linearRampToValueAtTime(1, at + FADE)
  old.out.gain.setValueAtTime(1, at)
  old.out.gain.linearRampToValueAtTime(0, at + FADE)
  old.end(at + FADE)
  return next
}

const glider = (c: BaseAudioContext) => (param: AudioParam, value: number) => param.setTargetAtTime(value, c.currentTime, GLIDE)

function chained<T extends AudioNode>(node: T, to: AudioNode): T {
  node.connect(to)
  return node
}

type Run = (buffer: AudioBuffer, to: AudioNode) => AudioBufferSourceNode
type Chain = { input: AudioNode } & Pick<Graph, 'set' | 'curve' | 'room'>

/** EQ, then the compressor and volume moves as one gain, then the fader with its sends to reverb and delay. */
function chain(c: BaseAudioContext, to: AudioNode, run: Run): Chain {
  const fader = chained(new GainNode(c), to)
  const send = new GainNode(c, { gain: 0, channelCount: 1, channelCountMode: 'explicit' })
  fader.connect(send)
  const echo = chained(new DelayNode(c, { maxDelayTime: LONGEST_ECHO, delayTime: 0.3 }), to)
  const echoes = chained(new GainNode(c, { gain: 0 }), echo)
  fader.connect(echoes)
  const again = chained(new GainNode(c, { gain: 0 }), echo)
  echo.connect(again)
  const squeeze = chained(new GainNode(c), fader)
  const eq: BiquadFilterNode[] = []
  for (let i = 0; i < BANDS; i++) eq.push(chained(new BiquadFilterNode(c, { type: 'peaking', gain: 0 }), eq.at(-1) ?? squeeze))

  const glide = glider(c)
  let gain: Part | null = null
  let reverb: Part | null = null

  function bend(node: BiquadFilterNode, band: Band | undefined) {
    glide(node.gain, band?.gain ?? 0)
    if (!band) return
    node.type = SHAPES[band.kind]
    glide(node.frequency, band.freq)
    if (band.kind === 'bell') glide(node.Q, bellQ(band))
  }

  return {
    input: eq.at(-1) ?? squeeze,
    set: (s) => {
      eq.forEach((node, i) => bend(node, s.eq[i]))
      glide(fader.gain, amp(s.level))
      glide(send.gain, s.room ? amp(s.room.send) : 0)
      glide(echoes.gain, s.delay ? amp(s.delay.level) : 0)
      glide(again.gain, s.delay ? amp(s.delay.feedback) : 0)
      if (s.delay) glide(echo.delayTime, s.delay.ms / 1000)
    },
    curve: (buffer) => {
      const out = new GainNode(c)
      out.connect(squeeze.gain)
      squeeze.gain.value = 0
      const source = run(buffer, out)
      source.addEventListener('ended', () => out.disconnect())
      gain = swap(gain, { out, end: (at) => source.stop(at) }, c.currentTime + 0.01)
    },
    room: (buffer) => {
      const out = chained(new GainNode(c), to)
      const node = chained(new ConvolverNode(c, { buffer, disableNormalization: true }), out)
      send.connect(node)
      const end = () => setTimeout(() => send.disconnect(node), 200)
      reverb = swap(reverb, { out, end }, c.currentTime + 0.01)
    },
  }
}

/** A loop's end rarely meets its start: a short dip there hides the click. */
function hideSeams(gain: AudioParam, first: number, every: number) {
  for (let at = first; at < first + ROUNDS * every; at += every) {
    gain.setValueAtTime(1, at - SEAM)
    gain.linearRampToValueAtTime(0, at)
    gain.linearRampToValueAtTime(1, at + SEAM)
  }
}

/** Every track running together, so that switching between them never loses the place. */
export function wire(c: BaseAudioContext, tracks: Tracks, { from, loop }: { from: number; loop: Loop | null }): Graph {
  const when = c.currentTime + LEAD
  /** What still plays. A gain curve is as long as the song, so the old ones have to go. */
  const running = new Set<AudioBufferSourceNode>()

  const run: Run = (buffer, to) => {
    const at = Math.max(when, c.currentTime + 0.01)
    const [loopStart, loopEnd] = loop ?? [0, 0]
    const source = chained(new AudioBufferSourceNode(c, { buffer, loop: loop !== null, loopStart, loopEnd }), to)
    source.start(at, position(from + at - when, loop))
    running.add(source)
    source.addEventListener('ended', () => running.delete(source))
    return source
  }

  const master = chained(new GainNode(c, { gain: 0 }), c.destination)
  master.gain.setValueAtTime(0, when)
  master.gain.linearRampToValueAtTime(HEADROOM, when + FADE)
  const whole = chained(new GainNode(c), master)
  if (loop) hideSeams(whole.gain, when + loop[1] - from, loop[1] - loop[0])
  const bus = () => chained(new GainNode(c, { gain: 0 }), whole)
  const [original, voice, inst, you] = [bus(), bus(), bus(), bus()]
  const { input, set, curve, room } = chain(c, you, run)

  if (tracks.original) run(tracks.original, original)
  if (tracks.voice) run(tracks.voice, voice)
  if (tracks.inst) run(tracks.inst, inst)
  if (tracks.vocal) run(tracks.vocal, input)
  const glide = glider(c)

  return {
    when,
    set,
    curve,
    room,
    mix: (ear, alone) => {
      const mine = ear === 'you'
      glide(original.gain, mine || alone ? 0 : 1)
      glide(voice.gain, !mine && alone ? 1 : 0)
      glide(inst.gain, mine && !alone ? 1 : 0)
      glide(you.gain, mine ? 1 : 0)
    },
    stop: () => {
      const t = c.currentTime
      master.gain.cancelScheduledValues(t)
      master.gain.setTargetAtTime(0, t, GLIDE)
      running.forEach((source) => source.stop(t + 0.08))
      setTimeout(() => master.disconnect(), 120)
    },
  }
}
