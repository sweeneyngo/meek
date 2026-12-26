import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import { type Reading, readings, said } from './readings'
import type { Delay, Echo, Report, Row } from './types'
import { judge } from './verdict'

const of = (r: Report, label: string): Reading | undefined => readings(r).find((x) => x.label === label)
/** The same report with some of one row changed. */
const changed = (r: Report, key: string, change: Partial<Row>): Report => {
  const one = (rows: Row[]) => rows.map((x) => (x.key === key ? { ...x, ...change } : x))
  return { ...r, dynamics: one(r.dynamics), space: one(r.space) }
}
const shown = (x: Reading | undefined) => [x?.label, x?.yours, x?.theirs, x?.unit].filter(Boolean).join(' ')
const echo: Echo = { ms: 370, note: '1/8D', level: -18, feedback: -9 }

/** A report in which every row of core's has numbers of its own: the original's, and how far off yours is. */
function apart(): Report {
  const rows: Record<string, [number, number]> = {
    level: [-5, -1.5],
    spread: [2, 1.3],
    micro: [9, -2.4],
    presence_p10: [4, 3],
    sib_peak: [39, -3.5],
    tail_early: [-18, -4],
    tail_rt60: [3.4, -1.1],
    tail_highs: [-1.7, 5],
    tail_lows: [-6.7, 4],
    tail_width: [-22, 7],
    width: [-15.6, 6],
  }
  const fit = { top_hz: 16000, before: 2.1, after: 1, bands: [{ kind: 'bell' as const, freq: 1000, gain: 3, bw: 1 }], by_band: [] }
  const r = report({}, { tone: { ...report().tone, fit }, delay: { orig: echo, yours: { ...echo, ms: 250 }, status: 'fix', advice: '' } })
  return Object.entries(rows).reduce((all, [key, [orig, diff]]) => changed(all, key, { orig, diff, status: 'fix' }), r)
}

describe('readings', () => {
  it('has all twelve under their own names, with yours beside the original’s', () => {
    const r = apart()
    expect(readings(r).map(shown)).toEqual([
      'tone 2.1 dB',
      'presence 7.0 4.0 dB',
      'esses 35.5 39.0 dB',
      'evenness 6.6 9.0 dB',
      'reverb −22.0 −18.0 dB',
      'decay 2.30 3.40 s',
      'reverb highs 3.3 −1.7 dB',
      'reverb width −15.0 −22.0 dB',
      'delay 250 370 ms',
      'width −9.6 −15.6 dB',
      'level −6.5 −5.0 dB',
      'swing 3.3 2.0 dB',
    ])
    expect(shown(of(changed(r, 'tail_lows', { diff: -8 }), 'reverb lows'))).toBe('reverb lows −14.7 −6.7 dB')
    expect(shown(of(changed(r, 'tail_early', { diff: -42 }), 'reverb'))).toBe('reverb none −18.0 dB')
    expect(shown(of(changed(r, 'level', { orig: -0.04, diff: 0 }), 'level'))).toBe('level 0.0 0.0 dB')
  })

  it('shows the part of the echo that core says is off, and the time when it says none', () => {
    const heard = (yours: Partial<Echo>, off?: Delay['off']) => {
      const delay: Delay = { orig: echo, yours: { ...echo, ...yours }, status: 'fix', advice: '' }
      return shown(readings(report({}, { delay: off ? { ...delay, off } : delay }))[8])
    }
    // 10 ms apart and 12 dB too quiet: the level is what is off.
    expect(heard({ ms: 380, level: -30 }, 'level')).toBe('delay level −30.0 −18.0 dB')
    // The level reads nearly the same, and the feedback is off.
    expect(heard({ level: -18.1, feedback: -3 }, 'feedback')).toBe('feedback −3.0 −9.0 dB')
    // An older meek doesn't say.
    expect(heard({ ms: 380, level: -30 })).toBe('delay 380 370 ms')
  })

  it('takes close enough and can’t tell from where the blocks get them', () => {
    expect(of(changed(report(), 'micro', { diff: 0.9, status: 'ok' }), 'evenness')?.status).toBe('ok')
    expect(of(report({ micro: 3 }), 'evenness')).toMatchObject({ status: 'fix', lean: 0.5 })
    const jumps = report({}, { rides: [{ start: 1, end: 2, db: 2 }] })
    expect(judge(jumps, 'level').word).toBe('Jumps around')
    expect(of(jumps, 'swing')).toMatchObject({ status: 'fix', sticks: 'a line' })
    const part = { start: 0, end: 9, name: 'A', inst: null, orig: 0, yours: 2, diff: 2, status: 'fix' as const, advice: '' }
    expect(of(report({}, { sections: [part] }), 'swing')).toMatchObject({ status: 'fix', sticks: 'a part' })
    expect(of(report({ spread: 2 }), 'swing')?.status).toBe('ok')
    const words = changed(report({}, { tone: { ...report().tone, fit: { top_hz: 16000, before: 3.1, after: 3.1, bands: [], by_band: [], left: { from: 4000, to: null, db: -3 } } } }), 'presence_p10', { diff: -4, status: 'ok' })
    expect(readings(words).filter(({ status }) => status === 'fix'), 'what meek leaves is nothing to do').toEqual([])
    expect(readings(words).flatMap((one) => (one.isLeft ? said(one) : []))).toEqual(['tone: 3.1 dB from the original, which may be your voice', 'presence: you −4.0 dB, original 0.0 dB, 4.0 dB under, which may be your voice'])
    const deaf = changed(report(), 'tail_early', { status: 'unknown', diff: null })
    expect(judge(deaf, 'room').word).toBe('By ear')
    expect(of(deaf, 'reverb')).toMatchObject({ yours: '', theirs: '', lean: null, status: 'unknown' })
  })
})
