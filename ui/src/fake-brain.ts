import type { Brain, Played } from './brain'
import { report } from './fixtures'
import type { Report, Settings } from './types'

/** What the pretend vocal needs. */
export const GOAL: Settings = {
  eq: [{ kind: 'high shelf', freq: 5000, gain: 5, bw: 1 }],
  comp: { threshold: -24, ratio: 4 },
  room: { decay: 1.4, send: -11, high_cut: 6000, low_cut: 200, width: 1 },
  delay: { ms: 400, level: -16, feedback: -6 },
  level: 4,
  moves: [[10, 14, 2]],
}
const ECHO = { ms: 400, note: '1/4', level: -16, feedback: -6 }

/** How far a vocal that needs `GOAL` is from the original once `s` is on it. */
export function measured(s: Settings): Report {
  const echo = { orig: ECHO, yours: s.delay ? ECHO : null, status: s.delay ? ('ok' as const) : ('fix' as const), advice: '' }
  const tone = report().tone
  const bright = s.eq.reduce((sum, b) => sum + b.gain, 0)
  const by_band: [number, number][] = [[8000, bright - 5]]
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
  loud: new Float32Array(1),
  heard: new Float32Array(1),
  cut: new Float32Array(1),
})

export type Change = Partial<Brain> & { measure?: (s: Settings) => Report; goal?: Settings }

const nothing = () => undefined

/** For tests: meek's rules for a vocal that needs exactly `goal`, and every question about it. */
export function fakeBrain({ measure = measured, goal = GOAL, ...change }: Change = {}) {
  const asked: Settings[] = []
  const brain: Brain = {
    open: async () => new Float32Array(1),
    recipe: async () => goal,
    solve: async (s, unit) => (unit === 'level' ? { ...s, level: goal.level, moves: goal.moves } : { ...s, [unit]: goal[unit] }),
    play: async (s) => {
      asked.push(s)
      return played(measure(s))
    },
    impulse: async () => [new Float32Array(1), new Float32Array(1)],
    close: nothing,
    ...change,
  }
  return { brain, asked }
}
