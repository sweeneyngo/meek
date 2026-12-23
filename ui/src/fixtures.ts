import type { Report, Row, Song } from './types'

const DYNAMICS = ['level', 'spread', 'micro', 'presence_p10', 'sib_peak']
const SPACE = ['tail_early', 'tail_rt60', 'tail_highs', 'tail_lows', 'tail_width', 'width']

/** For tests: a report where everything matches, except the rows in `off`, which are that many dB away. */
export function report(off: Record<string, number> = {}, change: Partial<Report> = {}): Report {
  const row = (key: string): Row => {
    const diff = off[key] ?? 0
    return { key, label: key, orig: 0, yours: diff, house: null, diff, tol: key.startsWith('tail') ? 3 : 1, status: diff === 0 ? 'ok' : 'fix', advice: '' }
  }
  return {
    lag_ms: 0,
    corr: 1,
    total: 10,
    missing: [],
    bleed: -40,
    level: off.level ?? 0,
    interval: [0, 0],
    dynamics: DYNAMICS.map(row),
    space: SPACE.map(row),
    delay: { orig: null, yours: null, status: 'ok', advice: '' },
    house_n: null,
    sections: [],
    tone: { pitched: true, floor_hz: 300, fit: { top_hz: 16000, before: 0, after: 0, bands: [], by_band: [] } },
    voice: { orig: [200, 300, 400], yours: [200, 300, 400], semis: 0, highpass: 180, sub_bass: null },
    rides: [],
    phrases: [],
    ...change,
  }
}

const here = { available: true, offset: 0 }

export function song(name: string, change: Partial<Song> = {}): Song {
  return {
    name,
    duration: 60,
    tempo: 120,
    sections: [],
    phrases: [[5, 8, 8]],
    envelope: { fps: 20, orig: [], yours: null },
    audio: { original: here, inst: here, vocal: here, voice: here },
    rig: true,
    check: { time: 'v0', input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 },
    report: null,
    ...change,
  }
}

export type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: Error) => void }

const unset = () => undefined

export function deferred<T>(): Deferred<T> {
  let resolve: Deferred<T>['resolve'] = unset
  let reject: Deferred<T>['reject'] = unset
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

export const tick = () => new Promise((r) => setTimeout(r, 0))
