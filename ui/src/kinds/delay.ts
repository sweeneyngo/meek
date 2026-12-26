import { num } from '../format'
import type { Delay, Echo, Repeats, Report } from '../types'
import { EAR, MATCH, said } from './judging'
import type { Kind, Verdict } from './kind'
import { like, send, set } from './panel'
import { DEEP, SILENT, WIDE, clamp, db, percent, sent } from './scale'
import * as typing from './typing'

const time = (v: number) => `${v.toFixed(0)} ms`

type Id = 'ms' | 'echo' | 'feedback'
const knobs: Kind<Repeats, Id>['knobs'] = {
  ms: {
    name: 'Time',
    scale: { lo: 60, hi: 1000, log: true },
    show: (v) => `${num(v, 0)} ms`,
    typed: { name: 'time', unit: 'ms', show: time },
    get: (d) => d.ms,
    set: (d, ms) => ({ ...d, ms }),
  },
  echo: {
    name: 'Amount',
    scale: { lo: SILENT, hi: 0 },
    show: sent,
    typed: { name: 'send', unit: 'dB', show: typing.sent },
    get: (d) => d.level,
    set: (d, level) => ({ ...d, level }),
  },
  feedback: {
    name: 'Feedback',
    scale: { lo: -30, hi: -1 },
    show: (v) => `${percent(v)}%`,
    typed: { name: 'feedback', unit: '%', show: (v) => `${percent(v)} %`, from: (n) => 20 * Math.log10(n / 100) },
    get: (d) => d.feedback,
    set: (d, feedback) => ({ ...d, feedback }),
  },
}

const apart = (a: number | null, b: number | null) => Math.abs((a ?? 0) - (b ?? 0))

/** Whether two echoes would pass for each other: the same time, and about as loud and as many. */
const alike = (a: Echo, b: Echo) => Math.abs(a.ms / b.ms - 1) <= 0.05 && apart(a.level, b.level) < 8 && apart(a.feedback, b.feedback) < 6

function judge({ delay: { status, orig, yours: mine } }: Report): Verdict {
  if (status === 'ok') return MATCH
  if (status === 'unknown') return EAR
  if (orig === null) return { status, word: 'Not in the original' }
  return mine === null ? { status, word: 'Missing' } : { status, word: 'Different', near: alike(orig, mine) }
}

/** How a delay differs in a part, and what would change that. Either may be the only one that has one. */
function differs(part: string, found?: Delay): [string, string] {
  if (found?.orig === null) return [`In ${part} the original has no delay, and yours has`, 'switch yours off there']
  if (found?.yours === null) return [`In ${part} the original has a delay, and yours has none`, 'add one there']
  return [`In ${part} your delay is not the original's`, 'give that part its own delay']
}

export const delay: Kind<Repeats, Id> = {
  name: 'echo',
  jp: '遅延',
  title: 'Delay',
  about: 'repeats in time',
  such: 'echo time 370',
  isSend: true,
  rest: { ms: 350, level: SILENT, feedback: -8 },
  untouched: (d) => ({ ...d, level: SILENT }),
  isDoing: (d) => d.level > SILENT + 0.2,
  knobs,
  main: (d) => time(d.ms),
  /** The word itself, then every time it comes back. */
  stamp(screen, { set: { ms, level, feedback } }, color) {
    const { w, h } = screen
    screen.row(h - 1, 'line', 2)
    screen.box({ x: 0, y: 0, w: 3, h }, color)
    const times = level > SILENT ? Math.floor((WIDE * 1000) / ms) : 0
    for (let n = 1; n <= times; n++) {
      const y = clamp(-(level + feedback * (n - 1)) / DEEP, 0, 1) * h
      screen.box({ x: ((n * ms) / 1000 / WIDE) * w, y, w: 3, h: h - y }, color, 0.6)
    }
  },
  judge,
  lacks: 'Missing',
  hears: ['delay'],
  differs: (part, odd) => differs(part, odd.delay),
  redo: 'Turn the delay in your project off',
  tips(r) {
    const beat = (r.delay.status !== 'unknown' && r.delay.orig?.note) || 'free time'
    return said(!beat.startsWith('free time'), `Synced to the song: ${beat}.`)
  },
  panels: {
    reaper: (d) => ({
      plugin: 'ReaDelay',
      maker: 'REAPER',
      controls: [
        send(knobs.echo, d),
        set('Wet', '0 dB', 0.8),
        set('Dry', '−inf dB', 0),
        like(knobs.ms, d, 'Length (time)'),
        // A new ReaDelay has 4.00 here, and adds it to the time.
        set('Length (musical)', '0', 0),
        like(knobs.feedback, d, 'Feedback', { value: db(d.feedback) }),
      ],
    }),
    plugins: (d) => ({
      plugin: 'ValhallaDelay',
      maker: 'Valhalla',
      controls: [
        send(knobs.echo, d),
        set('Mix', '100%', 1),
        like(knobs.ms, d, 'Delay'),
        like(knobs.feedback, d, 'Feedback', { rough: true }),
      ],
    }),
    live: (d) => ({
      plugin: 'Delay',
      maker: 'Ableton Live',
      controls: [
        send(knobs.echo, d),
        set('Dry/Wet', '100%', 1),
        like(knobs.ms, d, 'Time'),
        like(knobs.feedback, d, 'Feedback'),
      ],
    }),
  },
}
