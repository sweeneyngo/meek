import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import { type Reading, readings, said } from './readings'
import type { Echo, Report, Row } from './types'

const of = (r: Report, label: string): Reading => readings(r).find((x) => x.label === label) ?? { label: 'no such row', yours: '', theirs: '', unit: 'dB', lean: null, status: 'unknown' }
/** The same report with some of one row changed. */
const changed = (r: Report, key: string, change: Partial<Row>): Report => {
  const one = (rows: Row[]) => rows.map((x) => (x.key === key ? { ...x, ...change } : x))
  return { ...r, dynamics: one(r.dynamics), space: one(r.space) }
}
const unknown = (r: Report, key: string) => changed(r, key, { status: 'unknown', diff: null })

describe('readings', () => {
  it('has all twelve, in the order the chain takes, each with its unit', () => {
    expect(readings(report()).map((x) => `${x.label} ${x.unit}`)).toEqual([
      'tone dB',
      'presence dB',
      'esses dB',
      'evenness dB',
      'reverb dB',
      'decay s',
      'reverb highs dB',
      'reverb width dB',
      'delay ms',
      'width dB',
      'level dB',
      'swing dB',
    ])
  })

  it('shows yours as it is compared: the original’s and how far off you are', () => {
    const r = changed(report(), 'level', { orig: -5, yours: -3, diff: -1.5, status: 'fix' })
    expect(of(r, 'level')).toMatchObject({ yours: '−6.5', theirs: '−5.0', apart: '1.5 dB under' })
  })

  it('takes close enough from core, whatever the numbers look like', () => {
    expect(of(changed(report(), 'micro', { diff: 0.9, status: 'ok' }), 'evenness').status).toBe('ok')
    expect(of(changed(report(), 'micro', { diff: 0.1, status: 'fix' }), 'evenness').status).toBe('fix')
  })

  it('draws the same bar for the same number of times what is close enough, up to its end', () => {
    expect([of(report({ micro: 3 }), 'evenness').lean, of(report({ tail_early: -9 }), 'reverb').lean, of(report({ micro: -40 }), 'evenness').lean]).toEqual([0.5, -0.5, -1])
  })

  it('shows no number for what meek can’t tell', () => {
    const r = unknown(report({ tail_rt60: 1 }), 'tail_rt60')
    expect(of(r, 'decay')).toMatchObject({ yours: '', theirs: '', lean: null, status: 'unknown' })
    expect(said(of(r, 'decay'))).toBe('decay: meek can’t tell, so go by ear')
    const deaf = report({}, { tone: { ...report().tone, fit: null }, delay: { orig: null, yours: null, status: 'unknown', advice: '' } })
    for (const label of ['tone', 'delay']) expect(of(deaf, label)).toMatchObject({ yours: '', theirs: '', lean: null, status: 'unknown' })
  })

  it('says none where there is no reverb, and nothing at the sides', () => {
    const r = changed(changed(report(), 'tail_early', { orig: -18, yours: -60, diff: -42, status: 'fix' }), 'width', { orig: -12, yours: -60, diff: -48, status: 'fix' })
    for (const label of ['reverb', 'width']) expect(of(r, label)).toMatchObject({ yours: 'none', lean: -1 })
    expect(of(r, 'reverb').apart).toBeUndefined()
    expect(said(of(r, 'reverb'))).toBe('reverb: you none, original −18.0 dB, not close enough')
    expect(of(changed(report(), 'level', { orig: -70, diff: 0 }), 'level').theirs).toBe('−70.0')
  })

  it('tells how far your tone is from the original’s, which it has no number for', () => {
    const fit = { top_hz: 16000, before: 3, after: 1, bands: [{ kind: 'bell' as const, freq: 1000, gain: 3, bw: 1 }], by_band: [] }
    const off = of(report({}, { tone: { ...report().tone, fit } }), 'tone')
    expect(off).toMatchObject({ yours: '3.0', theirs: '', lean: 0.5, status: 'fix' })
    expect(said(off)).toBe('tone: 3.0 dB from the original, not close enough')
    expect(of(report({}, { tone: { ...report().tone, fit: { ...fit, bands: [] } } }), 'tone').status).toBe('ok')
  })

  it('shows the end of the reverb’s tone that is off, the highs first', () => {
    expect(of(report({ tail_lows: 4 }), 'reverb lows')).toMatchObject({ yours: '4.0', status: 'fix' })
    expect(of(report({ tail_lows: 4, tail_highs: -5 }), 'reverb highs')).toMatchObject({ yours: '−5.0', status: 'fix' })
    expect(of(unknown(report({ tail_lows: 4 }), 'tail_highs'), 'reverb lows').status).toBe('fix')
    expect(of(unknown(report(), 'tail_lows'), 'reverb tone').status).toBe('unknown')
  })

  const echo: Echo = { ms: 370, note: 'dotted 1/8', level: -18, feedback: -9 }
  const echoes = (orig: Echo | null, yours: Echo | null, status: 'ok' | 'fix' = 'fix') => readings(report({}, { delay: { orig, yours, status, advice: '' } }))[8]

  it('says which of the two has an echo, and when', () => {
    expect(echoes(echo, null)).toMatchObject({ label: 'delay', yours: 'none', theirs: '370', unit: 'ms', lean: -1, status: 'fix' })
    expect(echoes(null, echo)).toMatchObject({ yours: '370', theirs: 'none', lean: 1 })
    expect(echoes(echo, { ...echo, ms: 280 })).toMatchObject({ yours: '280', theirs: '370', lean: -90 / 370 })
    expect(echoes(null, null, 'ok')).toMatchObject({ yours: 'none', theirs: 'none', lean: 0, status: 'ok' })
    expect(echoes(echo, { ...echo, level: -20 }, 'ok')).toMatchObject({ label: 'delay', unit: 'ms', status: 'ok' })
  })

  it('shows what else differs when the two echoes keep the same time', () => {
    expect(echoes(echo, { ...echo, level: -24 })).toMatchObject({ label: 'delay level', yours: '−24.0', theirs: '−18.0', unit: 'dB', lean: -0.25 })
    expect(echoes(echo, { ...echo, feedback: -3 })).toMatchObject({ label: 'feedback', yours: '−3.0', theirs: '−9.0', unit: 'dB', lean: 0.25 })
  })

  it('counts the swing as close enough when no line and no part sticks out, as the fader does', () => {
    expect(of(report({ spread: 2 }), 'swing')).toMatchObject({ status: 'ok' })
    const rides = of(report({}, { rides: [{ start: 1, end: 2, db: 2 }] }), 'swing')
    expect(rides.status).toBe('fix')
    expect(said(rides)).toBe('swing: you 0.0 dB, original 0.0 dB, a line or a part sticks out, not close enough')
    const part = { start: 0, end: 9, name: 'A', inst: null, orig: 0, yours: 2, diff: 2, status: 'fix' as const, advice: '' }
    expect(of(report({}, { sections: [part] }), 'swing').status).toBe('fix')
  })

  it('reads a row as one sentence', () => {
    expect(said(of(report({ micro: 3 }), 'evenness'))).toBe('evenness: you 3.0 dB, original 0.0 dB, 3.0 dB over, not close enough')
    expect(said(of(report(), 'decay'))).toBe('decay: you 0.00 s, original 0.00 s, close enough')
    expect(said(of(changed(report(), 'tail_rt60', { orig: null, yours: null, diff: null }), 'decay'))).toBe('decay: you none, original none, close enough')
  })
})
