import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import type { Report, Unit } from './types'
import { extras, judge, redo } from './verdict'

const word = (unit: Unit, r: Report) => judge(r, unit).word
const heard = (by_band: [number, number][]) =>
  report({}, { tone: { pitched: true, floor_hz: 300, fit: { top_hz: 16000, before: 3, after: 1, bands: [{ kind: 'bell', freq: 1000, gain: 1, bw: 1 }], by_band } } })

describe('verdict', () => {
  it('has nothing to say about a match', () => {
    for (const unit of ['eq', 'comp', 'room', 'delay', 'level'] as const) expect(judge(report(), unit)).toEqual({ status: 'ok', word: 'Match' })
  })

  it('names the part of your tone that is furthest off', () => {
    expect(word('eq', heard([[500, 1], [2000, 0], [8000, -5]]))).toBe('Dull')
    expect(word('eq', heard([[500, 1], [2000, 0], [8000, 5]]))).toBe('Harsh')
    expect(word('eq', heard([[500, 1], [2000, 4], [8000, -2]]))).toBe('Honky')
    expect(word('eq', heard([[500, 6], [2000, 4], [8000, -2]]))).toBe('Muddy')
    expect(word('eq', heard([[500, -6]]))).toBe('Thin')
  })

  it('says which way a reading is off', () => {
    expect(word('comp', report({ micro: 3 }))).toBe('Uneven')
    expect(word('comp', report({ micro: -3 }))).toBe('Squashed')
    expect(word('level', report({ level: -3 }))).toBe('Too quiet')
    expect(word('level', report({ level: 3 }))).toBe('Too loud')
    expect(word('room', report({ tail_rt60: 1 }))).toBe('Too long')
    expect(word('room', report({ tail_early: -70, tail_highs: 3 }))).toBe('Dry')
  })

  it('names the amount of reverb before how it sounds, and says by how much it is over', () => {
    expect(judge(report({ tail_early: 8.4, tail_highs: 3 }), 'room')).toEqual({ status: 'fix', word: 'Too wet', more: 'about 8 dB' })
  })

  it('listens for moments that stick out once the level is right', () => {
    expect(word('level', report({}, { rides: [{ start: 1, end: 2, db: 3 }] }))).toBe('Jumps around')
  })

  it("leaves it to your ears when the original can't be judged", () => {
    const r = report()
    const space = r.space.map((x) => (x.key === 'tail_early' ? { ...x, diff: null, status: 'unknown' as const } : x))
    expect(judge({ ...r, space }, 'room')).toEqual({ status: 'unknown', word: 'By ear' })
    expect(word('delay', report({}, { delay: { orig: null, yours: null, status: 'unknown', advice: '' } }))).toBe('By ear')
  })

  it('compares the delays', () => {
    const echo = { ms: 400, note: '1/4', level: -16, feedback: -6 }
    const delay = (orig: typeof echo | null, yours: typeof echo | null) => word('delay', report({}, { delay: { orig, yours, status: 'fix', advice: '' } }))
    expect(delay(echo, null)).toBe('Missing')
    expect(delay(null, echo)).toBe('Not in the original')
    expect(delay(echo, { ...echo, ms: 300 })).toBe('Different')
  })

  it('says what to change in your project when you already have too much', () => {
    expect(redo('room', { status: 'fix', word: 'Too wet', more: 'about 8 dB' })).toBe('Turn the reverb in your project down about 8 dB, then drop a new render.')
    expect(redo('room', { status: 'fix', word: 'Too long' })).toBe('Your reverb is too long. Change it in your project, then drop a new render.')
  })

  it('adds what no unit here can do, only when it is needed', () => {
    expect(extras(report())).toEqual([])
    expect(extras(report({ sib_peak: 4, presence_p10: -3 }))).toEqual([
      'De-ess: your esses are 4 dB hotter.',
      "Duck the music's 1–5 kHz under the voice: it gets buried by 3 dB.",
    ])
    expect(extras(report({ sib_peak: -4, presence_p10: 3 }))).toEqual([])
  })
})
