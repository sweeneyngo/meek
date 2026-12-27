import type { Impulse } from './brain'
import { after, relay } from './fade'
import { BANDS, FLAT, cuts, flat } from './kinds/bands'
import type { AudioName, Band, Settings } from './types'

/** What you can listen to: the original song, your cover, or your take as it came, on the off-vocal. */
export type Ear = 'original' | 'you' | 'before'
/** What puts your take as it came beside the finished song, in dB: `lift` is for that take, so that both are as loud, and `room` for all of it, where that would be too loud to play. */
export type Even = { lift: number; room: number }

/** Start and end in seconds. */
export type Loop = [number, number]
export type Tracks = Partial<Record<AudioName, AudioBuffer>>

export type Graph = {
  /** When the sound starts, on the audio clock. */
  when: number
  set: (s: Settings) => void
  curve: (gain: AudioBuffer) => void
  room: (impulse: AudioBuffer) => void
  /** The finished song takes the place of your vocal and the music, or with nothing they are back. `mix` comes after it. */
  finished: (file: AudioBuffer | null) => void
  mix: (ear: Ear, alone: boolean) => void
  /** Sets your take as it came beside the finished song. `mix` comes after it. */
  even: (to: Even) => void
  stop: () => void
}

export const RATE = 48000
/** The slowest rate every browser plays. The gain curve has one value per millisecond. */
const CURVE_RATE = 8000
/** Room for a voice that is still too loud. Every source gets the same. */
export const HEADROOM = 0.7
const LEAD = 0.06
const GLIDE = 0.012
const FADE = 0.03
/** How long the sound dips for where a loop goes round, and for how many rounds that is planned ahead. */
const SEAM = 0.006
const ROUNDS = 400
const LONGEST_ECHO = 1.5
const SHAPES = { bell: 'peaking', 'low shelf': 'lowshelf', 'high shelf': 'highshelf', 'low cut': 'highpass', 'high cut': 'lowpass' } as const
/** The browser counts a cut's Q in dB: this is 3 dB down at its frequency, with no bump before it. */
const CUT_Q = 20 * Math.log10(Math.SQRT1_2)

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

const glider = (c: BaseAudioContext) => (param: AudioParam, value: number) => param.setTargetAtTime(value, c.currentTime, GLIDE)

function chained<T extends AudioNode>(node: T, to: AudioNode): T {
  node.connect(to)
  return node
}

/** A band as the browser's filter takes it. */
const tuned = (band: Band) => ({ type: SHAPES[band.kind], frequency: band.freq, gain: band.gain, Q: cuts(band.kind) ? CUT_Q : bellQ(band) })

/**
 * The EQ: a row of filters, one for each band it can have. They glide to new values, but a filter that changes its kind
 * clicks. So another kind comes in a new row, and the sound fades over to that.
 */
function filters(c: BaseAudioContext, to: AudioNode): { input: AudioNode; bend: (eq: Band[]) => void } {
  const input = new GainNode(c)
  const [glide, rows] = [glider(c), relay(c)]
  let bands = Array.from({ length: BANDS }, () => FLAT)
  let row: BiquadFilterNode[] = []

  const plug = () =>
    rows((out) => {
      let head: AudioNode = chained(out, to)
      row = bands.map((band) => {
        const node = chained(new BiquadFilterNode(c, tuned(band)), head)
        head = node
        return node
      })
      input.connect(head)
      return (at) => after(c, at, () => input.disconnect(head))
    })
  plug()

  return {
    input,
    bend: (eq) => {
      const before = bands
      bands = before.map((had, i) => eq[i] ?? flat(had))
      if (bands.some(({ kind }, i) => kind !== before[i]?.kind)) return plug()
      bands.map(tuned).forEach(({ frequency, gain, Q }, i) => {
        const node = row[i]
        if (!node) return
        glide(node.frequency, frequency)
        glide(node.gain, gain)
        glide(node.Q, Q)
      })
    },
  }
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
  const { input, bend } = filters(c, squeeze)

  const glide = glider(c)
  const [curves, rooms] = [relay(c), relay(c)]

  return {
    input,
    set: (s) => {
      bend(s.eq)
      glide(fader.gain, amp(s.level))
      glide(send.gain, s.room ? amp(s.room.send) : 0)
      glide(echoes.gain, s.delay ? amp(s.delay.level) : 0)
      glide(again.gain, s.delay ? amp(s.delay.feedback) : 0)
      if (s.delay) glide(echo.delayTime, s.delay.ms / 1000)
    },
    curve: (buffer) =>
      curves((out) => {
        out.connect(squeeze.gain)
        squeeze.gain.value = 0
        const source = run(buffer, out)
        source.addEventListener('ended', () => out.disconnect())
        return (at) => source.stop(at)
      }),
    room: (buffer) =>
      rooms((out) => {
        const node = chained(new ConvolverNode(c, { buffer, disableNormalization: true }), chained(out, to))
        send.connect(node)
        return (at) => after(c, at, () => send.disconnect(node))
      }),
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

/** The finished song in the place of what is `live`. It runs along while it isn't heard, so that a knob that is turned back has it again at the same moment. */
function standIn(glide: ReturnType<typeof glider>, live: GainNode, out: GainNode, start: (buffer: AudioBuffer) => AudioBufferSourceNode) {
  let file: { buffer: AudioBuffer; source: AudioBufferSourceNode } | null = null
  let isIn = false
  return {
    finished(buffer: AudioBuffer | null) {
      isIn = buffer !== null
      if (!buffer || file?.buffer === buffer) return
      // The one before it is of other knobs, so nobody hears that any more.
      file?.source.stop()
      file = { buffer, source: start(buffer) }
    },
    /** Your voice alone is not in the file. */
    swap(mine: boolean, alone: boolean) {
      const isHeard = isIn && !alone
      glide(live.gain, isHeard ? 0 : 1)
      glide(out.gain, mine && isHeard ? 1 : 0)
    },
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
  const quieter = chained(new GainNode(c), master)
  const whole = chained(new GainNode(c), quieter)
  if (loop) hideSeams(whole.gain, when + loop[1] - from, loop[1] - loop[0])
  const bus = (to = whole) => chained(new GainNode(c, { gain: 0 }), to)
  /** Your vocal and the music, which the finished song takes the place of. */
  const live = chained(new GainNode(c), whole)
  const [original, voice, inst, you, done] = [bus(), bus(), bus(live), bus(live), bus()]
  const { input, set, curve, room } = chain(c, you, run)
  /** Your take as it came, and the same music under it. Both run along, so that nothing starts anew when you ask for them. */
  const before = bus()
  const under = bus(before)
  let lift = 0

  if (tracks.original) run(tracks.original, original)
  if (tracks.voice) run(tracks.voice, voice)
  if (tracks.inst) run(tracks.inst, inst).connect(under)
  if (tracks.vocal) run(tracks.vocal, input).connect(before)
  const glide = glider(c)
  const { finished, swap } = standIn(glide, live, done, (buffer) => run(buffer, done))

  return {
    when,
    set,
    curve,
    room,
    finished,
    even: (to) => {
      lift = to.lift
      glide(quieter.gain, amp(to.room))
    },
    mix: (ear, alone) => {
      const [mine, theirs, music] = [Number(ear === 'you'), Number(ear === 'original'), Number(!alone)]
      glide(original.gain, theirs * music)
      glide(voice.gain, theirs * (1 - music))
      glide(before.gain, Number(ear === 'before') * amp(lift))
      glide(under.gain, music)
      glide(inst.gain, mine * music)
      glide(you.gain, mine)
      swap(ear === 'you', alone)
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
