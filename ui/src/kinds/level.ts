import { num } from '../format'
import type { Move, Report } from '../types'
import { MATCH, gap, near, off, row, said } from './judging'
import type { Kind, Panel, Setting, Verdict } from './kind'
import { like } from './panel'
import { clamp, db } from './scale'
import * as typing from './typing'

/** The volume moves are the song's own, and on or off as a whole. They stay while they are off, so that the same ones come back. */
type Fader = { level: number; riding: boolean; moves: Move[] }

const knobs: Kind<Fader, 'level'>['knobs'] = {
  level: {
    name: 'Vocal volume',
    scale: { lo: -24, hi: 24 },
    grows: 'both',
    show: db,
    typed: { name: 'level', unit: 'dB', show: typing.db },
    get: (f) => f.level,
    set: (f, to) => ({ ...f, level: to }),
  },
}

const MOVES: Setting<Fader> = {
  name: 'moves',
  takes: '<on>',
  range: 'on or off',
  show: ({ riding }) => (riding ? 'on' : 'off'),
  read: (text, f) => (text === 'on' || text === 'off' ? { ...f, riding: text === 'on' } : null),
}

function judge(r: Report): Verdict {
  const jumps = [...r.rides.map((x) => x.db), ...r.sections.filter((s) => s.status === 'fix').map((s) => s.diff ?? 0)]
  const word = off(r, 'level', ['Too quiet', 'Too loud']) ?? (jumps.length > 0 ? 'Jumps around' : null)
  if (word === null) return MATCH
  return { status: 'fix', word, near: r.dynamics.filter((x) => x.key === 'level').every(near) && jumps.every((by) => Math.abs(by) < 3) }
}

/** Every DAW has the same fader. */
const panel = (f: Fader): Panel => ({ plugin: 'Vocal track', maker: 'Mixer', controls: [like(knobs.level, f, 'Volume')] })

export const level: Kind<Fader, 'level'> = {
  name: 'fader',
  jp: '音量',
  title: 'Level',
  about: 'level of the voice',
  such: 'fader level -2',
  isSend: false,
  rest: { level: 0, riding: false, moves: [] },
  untouched: (f) => ({ ...f, level: 0, riding: false }),
  isDoing: (f) => f.level !== 0 || (f.riding && f.moves.length > 0),
  knobs,
  more: (f, goal) => (f.riding || goal.riding ? [MOVES] : []),
  main: (f) => typing.db(f.level),
  stamp(screen, { set }, color) {
    const { w, h } = screen
    const x = clamp((set.level + 24) / 48, 0, 1) * (w - 2)
    screen.column(w / 2, 'line', 2)
    screen.box({ x: 0, y: h * 0.3, w: x, h: h * 0.4 }, color, 0.6)
    screen.box({ x, y: 0, w: 2, h }, color)
  },
  judge,
  hears: [],
  redo: 'Even out the volume in your project',
  tips(r) {
    const wrong = (key: string) => (row(r, key)?.status === 'fix' ? gap(r, key) : 0)
    const [esses, buried] = [wrong('sib_peak'), wrong('presence_p10')]
    return [
      ...said(esses > 0, `De-ess: your esses are ${num(esses, 0)} dB hotter.`),
      ...said(buried < 0, `Duck the music's 1–5 kHz under the voice: it gets buried by ${num(-buried, 0)} dB.`),
    ]
  },
  panels: { reaper: panel, plugins: panel, live: panel },
}
