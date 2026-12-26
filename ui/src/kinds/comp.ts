import { num } from '../format'
import type { Comp, Report } from '../types'
import { EAR, MATCH, near, off, row, voiceIn } from './judging'
import type { Kind, Panel, Verdict } from './kind'
import { like, only, set } from './panel'
import { clamp, db } from './scale'
import * as typing from './typing'

const ratio = (v: number) => `${v.toFixed(1)}:1`

const knobs: Kind<Comp, 'threshold' | 'ratio'>['knobs'] = {
  threshold: {
    name: 'Threshold',
    scale: { lo: -60, hi: 0 },
    grows: 'down',
    show: db,
    typed: { name: 'threshold', unit: 'dB', show: typing.db },
    get: (c) => c.threshold,
    set: (c, threshold) => ({ ...c, threshold }),
  },
  ratio: {
    name: 'Ratio',
    scale: { lo: 1, hi: 12, log: true },
    show: (v) => `${num(v)} : 1`,
    typed: { name: 'ratio', unit: ':1', show: ratio },
    get: (c) => c.ratio,
    set: (c, to) => ({ ...c, ratio: to }),
  },
}

function judge(r: Report): Verdict {
  const word = off(r, 'micro', ['Squashed', 'Uneven'])
  if (word === null) return row(r, 'micro')?.status === 'unknown' ? EAR : MATCH
  return { status: 'fix', word, near: r.dynamics.filter((x) => x.key === 'micro').every(near) }
}

function compPanel(plugin: string, maker: string, makeup: string): (c: Comp) => Panel {
  return (c) => ({
    plugin,
    maker,
    controls: [like(knobs.threshold, c, 'Threshold'), like(knobs.ratio, c, 'Ratio'), set('Attack', '5 ms', 0.1), set('Release', '80 ms', 0.2), only(makeup, 'Off')],
  })
}

export const comp: Kind<Comp, 'threshold' | 'ratio'> = {
  name: 'comp',
  jp: '圧縮',
  title: 'Compressor',
  about: 'evens out words',
  such: 'comp ratio 3',
  isSend: false,
  rest: { threshold: 0, ratio: 3 },
  untouched: (c) => ({ ...c, threshold: 0 }),
  isDoing: (c) => c.threshold < -0.1 && c.ratio > 1.02,
  knobs,
  main: (c) => ratio(c.ratio),
  /** Hangs from the top, as far down as each moment is turned down. */
  stamp(screen, { cut }, color) {
    const { w, h } = screen
    const teeth = Math.ceil(w / 2)
    const size = cut.length / teeth
    for (let i = 0; i < teeth; i++) {
      let deepest = 0
      for (let j = Math.floor(i * size); j < (i + 1) * size; j++) deepest = Math.min(deepest, cut[j] ?? 0)
      screen.box({ x: 2 * i, y: 0, w: 1, h: clamp((-deepest / 14) * h, 1, h) }, color)
    }
  },
  judge,
  lacks: 'Uneven',
  hears: ['micro'],
  differs: (part, { diff }) => voiceIn(part, (diff ?? 0) < 0 ? 'more squashed' : 'less even', 'compressor'),
  redo: 'Use less compression or reverb in your project',
  panels: {
    reaper: compPanel('ReaComp', 'REAPER', 'Auto make up'),
    plugins: compPanel('Pro-C 3', 'FabFilter', 'Auto Gain'),
    live: compPanel('Compressor', 'Ableton Live', 'Makeup'),
  },
}
