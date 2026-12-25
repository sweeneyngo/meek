import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import { type Reading, readings } from './readings'
import type { Report, Row } from './types'
import { judge } from './verdict'

const of = (r: Report, label: string): Reading | undefined => readings(r).find((x) => x.label === label)
/** The same report with some of one row changed. */
const changed = (r: Report, key: string, change: Partial<Row>): Report => {
  const one = (rows: Row[]) => rows.map((x) => (x.key === key ? { ...x, ...change } : x))
  return { ...r, dynamics: one(r.dynamics), space: one(r.space) }
}

describe('readings', () => {
  it('has all twelve with their units, yours as it is compared with the original’s', () => {
    expect(readings(report()).map((x) => `${x.label} ${x.unit}`)).toEqual(
      ['tone dB', 'presence dB', 'esses dB', 'evenness dB', 'reverb dB', 'decay s', 'reverb highs dB', 'reverb width dB', 'delay ms', 'width dB', 'level dB', 'swing dB'],
    )
    const echo = { ms: 370, note: '1/8D', level: -18, feedback: -9 }
    let r = report({}, { delay: { orig: echo, yours: { ...echo, level: -24 }, status: 'fix', advice: '' } })
    r = changed(r, 'level', { orig: -5, yours: -3, diff: -1.5, status: 'fix' })
    r = changed(r, 'tail_early', { orig: -18, yours: -60, diff: -42, status: 'fix' })
    expect(of(r, 'level')).toMatchObject({ yours: '−6.5', theirs: '−5.0', apart: '1.5 dB under' })
    expect(of(r, 'reverb')).toMatchObject({ yours: 'none', theirs: '−18.0', lean: -1 })
    // The same time, so what differs is how loud.
    expect(of(r, 'delay level')).toMatchObject({ yours: '−24.0', theirs: '−18.0', unit: 'dB' })
  })

  it('takes close enough and can’t tell from where the lamps get them', () => {
    expect(of(changed(report(), 'micro', { diff: 0.9, status: 'ok' }), 'evenness')?.status).toBe('ok')
    expect(of(report({ micro: 3 }), 'evenness')).toMatchObject({ status: 'fix', lean: 0.5 })
    const jumps = report({}, { rides: [{ start: 1, end: 2, db: 2 }] })
    expect([judge(jumps, 'level').word, of(jumps, 'swing')?.status, of(report({ spread: 2 }), 'swing')?.status]).toEqual(['Jumps around', 'fix', 'ok'])
    const deaf = changed(report(), 'tail_early', { status: 'unknown', diff: null })
    expect(judge(deaf, 'room').word).toBe('By ear')
    expect(of(deaf, 'reverb')).toMatchObject({ yours: '', theirs: '', lean: null, status: 'unknown' })
  })
})
