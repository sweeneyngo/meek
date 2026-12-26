import { hz, num } from '../format'
import type { Odd, Report, Room } from '../types'
import { EAR, FLOOR, MATCH, gap, near, off, row } from './judging'
import type { Kind, Verdict } from './kind'
import { full, like, send, set } from './panel'
import { DEEP, SILENT, WIDE, clamp, sent } from './scale'
import * as typing from './typing'

const wide = (v: number) => `${num(100 * v, 0)}%`
const seconds = (v: number) => `${v.toFixed(2)} s`

type Id = 'decay' | 'send' | 'high_cut' | 'low_cut' | 'width'
const knobs: Kind<Room, Id>['knobs'] = {
  decay: {
    name: 'Decay',
    scale: { lo: 0.2, hi: 8, log: true },
    show: (v) => `${num(v, 2)} s`,
    typed: { name: 'decay', unit: 's', show: seconds },
    get: (r) => r.decay,
    set: (r, decay) => ({ ...r, decay }),
  },
  send: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    typed: { name: 'send', unit: 'dB', show: typing.sent },
    get: (r) => r.send,
    set: (r, to) => ({ ...r, send: to }),
  },
  high_cut: {
    name: 'High cut',
    scale: { lo: 1000, hi: 20000, log: true },
    show: hz,
    typed: { name: 'high-cut', unit: 'Hz', show: typing.hz },
    get: (r) => r.high_cut,
    set: (r, high_cut) => ({ ...r, high_cut }),
  },
  low_cut: {
    name: 'Low cut',
    scale: { lo: 20, hi: 1000, log: true },
    show: hz,
    typed: { name: 'low-cut', unit: 'Hz', show: typing.hz },
    get: (r) => r.low_cut,
    set: (r, low_cut) => ({ ...r, low_cut }),
  },
  width: {
    name: 'Width',
    scale: { lo: 0, hi: 1 },
    show: wide,
    typed: { name: 'width', unit: '%', show: (v) => `${(100 * v).toFixed(0)} %`, from: (n) => n / 100 },
    get: (r) => r.width,
    set: (r, width) => ({ ...r, width }),
  },
}

const TAILS: [string, [string, string]][] = [
  ['tail_early', ['Too dry', 'Too wet']],
  ['tail_rt60', ['Too short', 'Too long']],
  ['tail_highs', ['Too dark', 'Too bright']],
  ['tail_lows', ['Too thin', 'Too muddy']],
  ['tail_width', ['Too narrow', 'Too wide']],
  ['width', ['Too narrow', 'Too wide']],
]

const yours = (r: Report, key: string) => row(r, key)?.yours ?? 0

/** Whether you have no reverb at all where the original has some, or may have some. */
const dry = (r: Report) => row(r, 'tail_early')?.status !== 'ok' && yours(r, 'tail_early') < FLOOR

function less(key: string, word: string, db: number): string {
  if (word === 'Too wet') return `Turn the reverb in your project down about ${num(db, 0)} dB`
  return `Your ${key === 'width' ? 'voice' : 'reverb'} is ${word.toLowerCase()}. Change it in your project`
}

/** Every reading of the reverb that is off, the one that counts first. */
const wrongTails = (r: Report) =>
  TAILS.flatMap(([key, words]) => {
    const word = off(r, key, words)
    return word === null ? [] : [{ word, by: gap(r, key), key }]
  })

function judge(r: Report): Verdict {
  const [wrong] = wrongTails(r)
  if (!wrong) return row(r, 'tail_early')?.status === 'unknown' ? EAR : MATCH
  if (dry(r) && wrong.by < 0) return { status: 'fix', word: 'Dry' }
  return { status: 'fix', word: wrong.word, near: r.space.every(near), ask: less(wrong.key, wrong.word, wrong.by) }
}

/** The same words as a difference between two voices: a singer may be brighter in one part on purpose. */
const THAN: Record<string, string> = {
  'Too short': 'shorter',
  'Too long': 'longer',
  'Too dark': 'darker',
  'Too bright': 'brighter',
  'Too thin': 'thinner',
  'Too muddy': 'muddier',
  'Too narrow': 'narrower',
  'Too wide': 'wider',
}

function thanIn(key: string, by: number): string {
  const [under, over] = TAILS.find(([tail]) => tail === key)?.[1] ?? ['', '']
  return THAN[by < 0 ? under : over] ?? 'different'
}

/** How a part's reverb or voice differs, and what would change that. */
function differs(part: string, { key, diff }: Odd): [string, string] {
  const by = diff ?? 0
  if (key === 'tail_early') return [`In ${part} your reverb is about ${num(Math.abs(by), 0)} dB ${by < 0 ? 'quieter' : 'louder'} than the original's`, `turn it ${by < 0 ? 'up' : 'down'} there`]
  const than = thanIn(key, by)
  if (key === 'width') return [`In ${part} your voice is ${than} than the original's`, by < 0 ? 'add doubles or a wider reverb there' : 'use fewer doubles or less reverb there']
  return [`In ${part} your reverb is ${than} than the original's`, 'give that part its own reverb']
}

export const room: Kind<Room, Id> = {
  name: 'verb',
  jp: '残響',
  title: 'Reverb',
  about: 'space around the voice',
  such: 'verb decay 1.8',
  isSend: true,
  rest: { decay: 1.5, send: SILENT, high_cut: 7000, low_cut: 200, width: 1 },
  untouched: (r) => ({ ...r, send: SILENT }),
  isDoing: (r) => r.send > SILENT + 0.2,
  knobs,
  main: (r) => seconds(r.decay),
  stamp(screen, { set: { send: amount, decay } }, color) {
    const { w, h } = screen
    screen.row(h - 1, 'line', 2)
    if (amount <= SILENT) return
    for (let x = 0; x < w; x++) {
      const u = x / w
      const y = clamp((6 - amount + (60 * u * WIDE) / decay) / DEEP, 0, 1) * h
      screen.box({ x, y, w: 1, h: h - y }, color, 0.8 - 0.75 * u)
    }
  },
  judge,
  lacks: 'Dry',
  hears: TAILS.map(([key]) => key),
  differs,
  besides(r, odd) {
    const [wrong] = wrongTails(r)
    return wrong !== undefined && judge(r).near !== true && !odd.some(({ key }) => key === wrong.key)
  },
  redo: 'Change the reverb in your project',
  panels: {
    reaper: (r) => ({
      plugin: 'ReaVerbate',
      maker: 'REAPER',
      controls: [
        send(knobs.send, r),
        set('Wet', '0 dB', 0.8),
        set('Dry', '−inf dB', 0),
        like(knobs.decay, r, 'Room size', { rough: true }),
        like(knobs.width, r, 'Stereo width'),
        set('Initial delay', '20 ms', 0.1),
        like(knobs.high_cut, r, 'Lowpass', { value: full(r.high_cut) }),
        like(knobs.low_cut, r, 'Highpass', { value: full(r.low_cut) }),
      ],
    }),
    plugins: (r) => ({
      plugin: 'VintageVerb',
      maker: 'Valhalla',
      controls: [
        send(knobs.send, r),
        set('Mix', '100%', 1),
        set('PreDelay', '20 ms', 0.15),
        like(knobs.decay, r, 'Decay'),
        like(knobs.high_cut, r, 'HighCut', { rough: true }),
        like(knobs.low_cut, r, 'LowCut', { rough: true }),
      ],
    }),
    live: (r) => ({
      plugin: 'Reverb',
      maker: 'Ableton Live',
      controls: [
        send(knobs.send, r),
        set('Dry/Wet', '100%', 1),
        set('Predelay', '20 ms', 0.15),
        like(knobs.decay, r, 'Decay'),
        like(knobs.width, r, 'Stereo', { value: `${num(120 * r.width, 0)}°`, rough: true }),
        like(knobs.high_cut, r, 'Hi Cut', { rough: true }),
        like(knobs.low_cut, r, 'Lo Cut', { rough: true }),
      ],
    }),
  },
}
