import { describe, expect, it } from 'vitest'
import { recipe } from './recipe'
import type { Report, Row } from './types'

const row = (key: string, status: Row['status'], advice = 'ok'): Row => ({
  key,
  label: key,
  orig: 1,
  yours: 2,
  house: null,
  diff: 1,
  status,
  advice,
})

const base = (): Report => ({
  lag_ms: 0,
  corr: 0.9,
  total: 10,
  missing: [],
  bleed: -40,
  level: 0.1,
  interval: [-0.2, 0.3],
  dynamics: [row('level', 'ok'), row('micro', 'ok')],
  space: [row('tail_early', 'ok')],
  delay: { orig: null, yours: null, status: 'ok', advice: 'neither has audible echoes in the phrase gaps: ok' },
  house_n: null,
  sections: [],
  tone: { pitched: true, floor_hz: 300, fit: { top_hz: 10000, before: 0.4, after: 0.4, bands: [], by_band: [] } },
  voice: { orig: [200, 300, 500], yours: [210, 310, 520], semis: 0.6, highpass: 168, sub_bass: -40 },
  rides: [],
  phrases: [],
})

describe('recipe', () => {
  it('has no steps when everything matches', () => {
    const plan = recipe(base())
    expect(plan.steps).toEqual([])
    expect(plan.tips[0]).toContain('High-pass around 168 Hz')
  })

  it('orders level, EQ, other fixes, delay, sections, then rides', () => {
    const r = base()
    r.dynamics = [row('level', 'fix', 'lower the vocal 3.0 dB'), row('micro', 'fix', 'compress harder')]
    r.space = [row('tail_early', 'fix', 'raise reverb sends ~4 dB')]
    r.tone.fit = { top_hz: 10000, before: 2.7, after: 0.7, bands: [{ kind: 'bell', freq: 3150, gain: 3, bw: 1 }], by_band: [] }
    r.delay = { orig: { ms: 390, note: '1/8', level: -15, feedback: -7 }, yours: null, status: 'fix', advice: 'the original echoes …; yours has none: add a delay send' }
    r.sections = [{ start: 30, end: 60, name: 'Chorus', inst: 2, orig: 1, yours: 4, diff: 3, status: 'fix', advice: 'lower this section 3.0 dB' }]
    r.rides = [{ start: 39.5, end: 53.1, db: -4 }]
    const plan = recipe(r)
    expect(plan.steps.map((s) => s.kind)).toEqual(['level', 'eq', 'row', 'row', 'delay', 'section', 'rides'])
    expect(plan.steps.slice(0, 4).map((s) => s.title)).toEqual([
      'Lower the vocal 3.0 dB',
      'EQ the vocal: 1 band',
      'Compress harder',
      'Raise reverb sends ~4 dB',
    ])
    expect(plan.steps[4]?.title).toBe('Add a delay send')
    expect(plan.steps[5]?.title).toBe('Lower Chorus 3.0 dB')
  })

  it('names single-letter sections as sections', () => {
    const r = base()
    r.sections = [{ start: 0, end: 9, name: 'D', inst: 0, orig: 1, yours: 3, diff: 2, status: 'fix', advice: 'lower this section 2.0 dB' }]
    expect(recipe(r).steps[0]?.title).toBe('Lower section D 2.0 dB')
  })

  it("lists readings it couldn't judge separately", () => {
    const r = base()
    r.space = [row('tail_rt60', 'unknown', "can't measure (too few clean phrase gaps)")]
    r.delay = { orig: null, yours: null, status: 'unknown', advice: 'set the delay by ear' }
    expect(recipe(r).unknown).toEqual(["tail_rt60: can't measure (too few clean phrase gaps)", 'Delay: set the delay by ear'])
  })
})
