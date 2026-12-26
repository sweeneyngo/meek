import type { Desk } from './desk'
import { SILENT, cuts } from './desk'
import { hz, num, signed } from './format'
import { KNOBS, type KnobId, percent, place, scaleOf } from './knobs'
import type { Band, Unit } from './types'

export type Daw = 'reaper' | 'plugins' | 'live'

export const DAWS: { id: Daw; label: string }[] = [
  { id: 'reaper', label: 'REAPER' },
  { id: 'plugins', label: 'FabFilter + Valhalla' },
  { id: 'live', label: 'Ableton Live' },
]

/** One control as the other program names it. `at` places its knob or slider; without it, it's a choice. */
export type Control = { name: string; value: string; at?: number; rough?: boolean }
export type Panel = { plugin: string; maker: string; controls: Control[] }

const db = (v: number) => `${signed(v)} dB`
const quiet = (v: number) => (v <= SILENT + 0.2 ? '−inf dB' : db(v))
const full = (f: number) => `${Math.round(f)} Hz`

/** A control that sits where one of the rack's own knobs does. */
function like(id: KnobId, d: Desk, name: string, more: { value?: string; band?: number; rough?: boolean } = {}): Control {
  const v = KNOBS[id].get(d, more.band ?? 0)
  const { value = KNOBS[id].show(v), rough = false } = more
  return { name, value, at: place(scaleOf(id, v), v), rough }
}

const only = (name: string, value: string): Control => ({ name, value })
const set = (name: string, value: string, at: number): Control => ({ name, value, at })
const send = (d: Desk, id: 'send' | 'echo') => like(id, d, 'Send', { value: quiet(KNOBS[id].get(d, 0)) })

/** How wide REAPER would call a shelf as gentle as meek's, or a cut, by its own way of counting bells. */
const SHELF = 1.9

/** A bell's width in octaves from its Q, the other way round from `q`. */
export function widthOf(value: number, freq: number): number {
  const w = (2 * Math.PI * freq) / 48000
  return (2 * Math.asinh(1 / (2 * value)) * Math.sin(w)) / (Math.LN2 * w)
}

/** Bell widths: octaves in REAPER, a Q elsewhere. FabFilter counts its Q from a wider bell than the others. */
export function q({ freq, bw, kind }: Band, times: number): number {
  if (kind !== 'bell') return times * Math.SQRT1_2
  const w = (2 * Math.PI * freq) / 48000
  return times / (2 * Math.sinh(((Math.LN2 / 2) * bw * w) / Math.sin(w)))
}

const SHAPE: Record<Daw, Record<Band['kind'], string>> = {
  reaper: { bell: 'Band', 'low shelf': 'Low shelf', 'high shelf': 'High shelf', 'low cut': 'High pass', 'high cut': 'Low pass' },
  plugins: { bell: 'Bell', 'low shelf': 'Low Shelf', 'high shelf': 'High Shelf', 'low cut': 'Low Cut', 'high cut': 'High Cut' },
  live: { bell: 'Bell', 'low shelf': 'Low Shelf', 'high shelf': 'High Shelf', 'low cut': '12 dB Low Cut', 'high cut': '12 dB High Cut' },
}

type Show = (d: Desk, band: number) => Panel

function eqPanel(daw: Daw, plugin: string, maker: string): Show {
  return (d, band) => {
    const b = d.eq[band] ?? { kind: 'bell', freq: 1000, gain: 0, bw: 1 }
    const octaves = b.kind === 'bell' ? b.bw : SHELF
    const width = {
      reaper: { ...set('Bandwidth', `${num(octaves)} oct`, octaves / 4), rough: b.kind !== 'bell' && !cuts(b.kind) },
      plugins: { ...set('Q', num(q(b, Math.SQRT2)), 0.5), rough: b.kind === 'bell' },
      live: { ...set('Q', num(q(b, 1), 2), 0.5), rough: b.kind === 'bell' },
    }
    const names = { reaper: 'Type', plugins: 'Shape', live: 'Filter' }
    const freq = like('freq', d, daw === 'live' ? 'Freq' : 'Frequency', { band, value: daw === 'reaper' ? full(b.freq) : hz(b.freq) })
    const gain = like('gain', d, 'Gain', { band })
    // A cut has no gain. ReaEQ shows one on every band, FabFilter asks how steep a cut is, and Live says it with the kind.
    const amount = cuts(b.kind) ? { reaper: [gain], plugins: [only('Slope', '12 dB/oct')], live: [] }[daw] : [gain]
    return { plugin, maker, controls: [only(names[daw], SHAPE[daw][b.kind]), freq, ...amount, width[daw]] }
  }
}

function compPanel(plugin: string, maker: string, makeup: string): Show {
  return (d) => ({
    plugin,
    maker,
    controls: [like('threshold', d, 'Threshold'), like('ratio', d, 'Ratio'), set('Attack', '5 ms', 0.1), set('Release', '80 ms', 0.2), only(makeup, 'Off')],
  })
}

const LEVEL: Show = (d) => ({ plugin: 'Vocal track', maker: 'Mixer', controls: [like('level', d, 'Volume')] })

const wide = (d: Desk) => `${num(100 * d.room.width, 0)}%`

export const PANELS: Record<Daw, Record<Unit, Show>> = {
  reaper: {
    eq: eqPanel('reaper', 'ReaEQ', 'REAPER'),
    comp: compPanel('ReaComp', 'REAPER', 'Auto make up'),
    room: (d) => ({
      plugin: 'ReaVerbate',
      maker: 'REAPER',
      controls: [
        send(d, 'send'),
        set('Wet', '0 dB', 0.8),
        set('Dry', '−inf dB', 0),
        like('decay', d, 'Room size', { rough: true }),
        like('width', d, 'Stereo width', { value: wide(d) }),
        set('Initial delay', '20 ms', 0.1),
        like('high_cut', d, 'Lowpass', { value: full(d.room.high_cut) }),
        like('low_cut', d, 'Highpass', { value: full(d.room.low_cut) }),
      ],
    }),
    delay: (d) => ({
      plugin: 'ReaDelay',
      maker: 'REAPER',
      controls: [
        send(d, 'echo'),
        set('Wet', '0 dB', 0.8),
        set('Dry', '−inf dB', 0),
        like('ms', d, 'Length (time)'),
        // A new ReaDelay has 4.00 here, and adds it to the time.
        set('Length (musical)', '0', 0),
        like('feedback', d, 'Feedback', { value: db(d.delay.feedback) }),
      ],
    }),
    level: LEVEL,
  },
  plugins: {
    eq: eqPanel('plugins', 'Pro-Q 4', 'FabFilter'),
    comp: compPanel('Pro-C 3', 'FabFilter', 'Auto Gain'),
    room: (d) => ({
      plugin: 'VintageVerb',
      maker: 'Valhalla',
      controls: [
        send(d, 'send'),
        set('Mix', '100%', 1),
        set('PreDelay', '20 ms', 0.15),
        like('decay', d, 'Decay'),
        like('high_cut', d, 'HighCut', { rough: true }),
        like('low_cut', d, 'LowCut', { rough: true }),
      ],
    }),
    delay: (d) => ({
      plugin: 'ValhallaDelay',
      maker: 'Valhalla',
      controls: [
        send(d, 'echo'),
        set('Mix', '100%', 1),
        like('ms', d, 'Delay'),
        like('feedback', d, 'Feedback', { value: `${percent(d.delay.feedback)}%`, rough: true }),
      ],
    }),
    level: LEVEL,
  },
  live: {
    eq: eqPanel('live', 'EQ Eight', 'Ableton Live'),
    comp: compPanel('Compressor', 'Ableton Live', 'Makeup'),
    room: (d) => ({
      plugin: 'Reverb',
      maker: 'Ableton Live',
      controls: [
        send(d, 'send'),
        set('Dry/Wet', '100%', 1),
        set('Predelay', '20 ms', 0.15),
        like('decay', d, 'Decay'),
        like('width', d, 'Stereo', { value: `${num(120 * d.room.width, 0)}°`, rough: true }),
        like('high_cut', d, 'Hi Cut', { rough: true }),
        like('low_cut', d, 'Lo Cut', { rough: true }),
      ],
    }),
    delay: (d) => ({
      plugin: 'Delay',
      maker: 'Ableton Live',
      controls: [
        send(d, 'echo'),
        set('Dry/Wet', '100%', 1),
        like('ms', d, 'Time'),
        like('feedback', d, 'Feedback', { value: `${percent(d.delay.feedback)}%` }),
      ],
    }),
    level: LEVEL,
  },
}

/** Where each unit lives in a project. */
export const TRACKS: { name: string; units: Unit[] }[] = [
  { name: 'Vocal track', units: ['eq', 'comp', 'level'] },
  { name: 'Reverb track', units: ['room'] },
  { name: 'Delay track', units: ['delay'] },
]
