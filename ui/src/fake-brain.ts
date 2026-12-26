import type { Brain, Played } from './brain'
import { ID, blockIn, fromSettings, toSettings } from './chain'
import { without } from './desk'
import { report, tick } from './fixtures'
import type { Glide } from './glide'
import { type Sink, openRack } from './rack'
import type { Report, Settings, Unit } from './types'

/** What the pretend vocal needs, in the order core writes it. */
export const GOAL: Settings = {
  comp: { ratio: 4, threshold: -24 },
  delay: { feedback: -6, level: -16, ms: 400 },
  eq: [{ bw: 1, freq: 5000, gain: 5, kind: 'high shelf' }],
  level: 4,
  moves: [[10, 14, 2]],
  room: { decay: 1.4, high_cut: 6000, low_cut: 200, send: -11, width: 1 },
}
const ECHO = { ms: 400, note: '1/4', level: -16, feedback: -6 }

/** How far a vocal that needs `GOAL` is from the original once `s` is on it. */
export function measured(s: Settings): Report {
  const echo = { orig: ECHO, yours: s.delay ? ECHO : null, status: s.delay ? ('ok' as const) : ('fix' as const), advice: '' }
  const tone = report().tone
  const bright = s.eq.reduce((sum, b) => sum + b.gain, 0)
  // The gap is wider than the band, as it is in core: meek only goes a part of the way.
  const by_band: [number, number][] = [[8000, 2 * (bright - 5)]]
  const fit = { top_hz: 16000, before: 0, after: 0, bands: bright === 5 ? [] : GOAL.eq, by_band }
  const off = {
    micro: s.comp ? 0 : 3,
    tail_early: s.room ? s.room.send + 11 : -70,
    level: s.level - 4,
  }
  return report(off, { delay: echo, tone: { ...tone, fit }, rides: s.moves.length > 0 ? [] : [{ start: 10, end: 14, db: 2 }] })
}

export const played = (r: Report): Played => ({
  report: r,
  tone: { orig: [], yours: [] },
  gain: new Float32Array(1),
  heard: new Float32Array(1),
  cut: new Float32Array(1),
})

/** The pretend rules go by `Settings`, whatever the rack asks with. So they hear one of a kind: the last that works. */
export type Change = {
  measure?: (s: Settings) => Report
  goal?: Settings
  solve?: (s: Settings, unit: Unit) => Promise<Settings>
  play?: (s: Settings) => Promise<Played>
}

const nothing = () => undefined

/** For tests: meek's rules for a vocal that needs exactly `goal`, and every question about it. */
export function fakeBrain({ measure = measured, goal = GOAL, ...change }: Change = {}) {
  const asked: Settings[] = []
  const solve = change.solve ?? (async (s, unit) => (unit === 'level' ? { ...s, level: goal.level, moves: goal.moves } : { ...s, [unit]: goal[unit] }))
  const play =
    change.play ??
    (async (s) => {
      asked.push(s)
      return played(measure(s))
    })
  const brain: Brain = {
    open: async () => new Float32Array(1),
    recipe: async () => fromSettings(goal),
    solve: async (chain, id) => {
      const { unit, on, lock } = blockIn(chain, id)
      return { ...blockIn(fromSettings(await solve(without(toSettings(chain), unit), unit)), ID[unit]), id, on, lock }
    },
    play: (chain) => play(toSettings(chain)),
    impulse: async () => [new Float32Array(1), new Float32Array(1)],
    close: nothing,
  }
  return { brain, asked }
}

/** Knobs that are where they should be at once. */
const at1: Glide = (step) => {
  step(1)
  return nothing
}

/** A rack for a pretend vocal, and all it sends to be heard. */
export function harness(change: Change = {}) {
  const sent: Settings[] = []
  const rooms: number[] = []
  const { brain, asked } = fakeBrain(change)
  const sink: Sink = { set: (chain) => sent.push(toSettings(chain)), curve: nothing, room: () => rooms.push(sent.at(-1)?.room?.decay ?? 0) }
  return { asked, sent, rooms, rack: (glide: Glide = at1) => openRack(brain, sink, new ArrayBuffer(0), glide) }
}

/** Lets every answer that is on its way come in. */
export const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}
