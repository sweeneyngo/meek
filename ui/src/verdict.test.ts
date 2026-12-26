import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import type { Band, Odd, Report, Unit } from './types'
import { inRender, inSong, judge, redo, tips, withCuts } from './verdict'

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

  it('never calls a voice dry that has reverb, even in mono', () => {
    expect(word('room', report({ tail_early: 8, width: -70 }))).toBe('Too wet')
    expect(word('room', report({ tail_early: -8, width: -70 }))).toBe('Too dry')
    expect(word('room', report({ width: -70 }))).toBe('Too narrow')
  })

  it("doesn't miss reverb that the original hasn't got either", () => {
    const dry = (width: number) => {
      const r = report({ width })
      return { ...r, space: r.space.map((x) => (x.key === 'tail_early' ? { ...x, orig: -60, yours: -60 } : x)) }
    }
    expect([word('room', dry(8)), word('room', dry(-8)), word('room', dry(0))]).toEqual(['Too wide', 'Too narrow', 'Match'])
  })

  it('knows what is off by little: about twice what would still be a match', () => {
    const near = (unit: Unit, r: Report) => judge(r, unit).near
    expect([near('comp', report({ micro: 1.9 })), near('comp', report({ micro: 2.1 }))]).toEqual([true, false])
    expect([near('room', report({ tail_early: 5 })), near('room', report({ tail_early: 5, tail_rt60: 7 }))]).toEqual([true, false])
    const jump = (db: number) => report({ level: 1.5 }, { rides: [{ start: 1, end: 2, db }] })
    expect([near('level', jump(2.5)), near('level', jump(-4))]).toEqual([true, false])
    const tone = (gain: number) => report({}, { tone: { ...report().tone, fit: { top_hz: 16000, before: 3, after: 1, bands: [{ kind: 'bell', freq: 1000, gain, bw: 1 }], by_band: [] } } })
    expect([near('eq', tone(-2)), near('eq', tone(-5))]).toEqual([true, false])
  })

  it('names the amount of reverb before how it sounds, and says by how much it is over', () => {
    expect(judge(report({ tail_early: 8.4, tail_highs: 3 }), 'room')).toEqual({ status: 'fix', word: 'Too wet', near: false, ask: 'Turn the reverb in your project down about 8 dB' })
  })

  it('listens for moments that stick out once the level is right', () => {
    expect(word('level', report({}, { rides: [{ start: 1, end: 2, db: 3 }] }))).toBe('Jumps around')
  })

  it("leaves it to your ears when the original can't be judged", () => {
    const r = report()
    const space = r.space.map((x) => (x.key === 'tail_early' ? { ...x, diff: null, status: 'unknown' as const } : x))
    expect(judge({ ...r, space }, 'room')).toEqual({ status: 'unknown', word: 'By ear' })
    expect(word('delay', report({}, { delay: { orig: null, yours: null, status: 'unknown', advice: '' } }))).toBe('By ear')
    const dynamics = r.dynamics.map((x) => (x.key === 'micro' ? { ...x, status: 'unknown' as const } : x))
    expect(judge({ ...r, dynamics }, 'comp')).toEqual({ status: 'unknown', word: 'By ear' })
  })

  it('compares the delays', () => {
    const echo = { ms: 400, note: '1/4', level: -16, feedback: -6 }
    const delay = (orig: typeof echo | null, yours: typeof echo | null) => word('delay', report({}, { delay: { orig, yours, status: 'fix', advice: '' } }))
    expect(delay(echo, null)).toBe('Missing')
    expect(delay(null, echo)).toBe('Not in the original')
    expect(delay(echo, { ...echo, ms: 300 })).toBe('Different')
    const near = (yours: typeof echo) => judge(report({}, { delay: { orig: echo, yours, status: 'fix', advice: '' } }), 'delay').near
    expect([near({ ...echo, ms: 410, level: -21 }), near({ ...echo, ms: 300 }), near({ ...echo, level: -30 })]).toEqual([true, false, false])
  })

  it('says what to change in your project when you already have too much', () => {
    const asks = (unit: Unit, off: Record<string, number>, drop = true) => redo(unit, judge(report(off), unit), drop)
    expect(asks('room', { tail_early: 8.4 })).toBe('Turn the reverb in your project down about 8 dB, then drop a new render.')
    expect(asks('room', { tail_rt60: 1 })).toBe('Your reverb is too long. Change it in your project, then drop a new render.')
    expect(asks('room', { width: 8 })).toBe('Your voice is too wide. Change it in your project, then drop a new render.')
    expect(asks('comp', { micro: -3 }, false), 'where there is nowhere to drop one').toBe('Use less compression or reverb in your project.')
  })

  it('names the one part that is off, once the song as a whole can say no more', () => {
    const odd = (part: string, key: string, diff: number) => ({ part, key, label: '', diff, advice: '' })
    const [wide, wet] = [odd('Verse', 'width', 11), odd('Verse', 'tail_early', 15.2)]
    const said = (r: Report, unit: Unit = 'room') => [judge(r, unit).word, inSong(judge(r, unit)).word]
    expect(said(report({}, { odd: [wide, wet] }))).toEqual(['Not in the Verse', 'Match'])
    expect(said(report({ width: 5 }, { odd: [wide] })), 'the song is off because the verse is').toEqual(['Not in the Verse', 'Too wide'])
    expect(said(report({ tail_rt60: 9 }, { odd: [wide] })), 'all of the song needs something else first').toEqual(['Too long', 'Too long'])
    expect(said(report({}, { odd: [wet] }), 'comp')[0]).toBe('Match')
    const fit = { top_hz: 16000, before: 9, after: 2, bands: [], by_band: [[8000, 9]] satisfies [number, number][] }
    const asks = (unit: Unit, ...parts: Odd[]) => redo(unit, judge(report({}, { odd: parts }), unit), true)
    expect(asks('room', wide, wet)).toBe("In the Verse your reverb is about 15 dB louder than the original's. If that isn't on purpose, turn it down there in your project, then drop a new render.")
    expect(asks('eq', { ...odd('Verse', 'tone', -12), fit })).toBe("In the Verse your voice is harsher than the original's. If that isn't on purpose, give that part its own EQ in your project, then drop a new render.")
    const echo = { ms: 400, note: '1/4', level: -16, feedback: -6 }
    const only = { ...odd('Verse', 'delay', 0), delay: { orig: null, yours: echo, status: 'fix' as const, advice: '' } }
    expect(asks('delay', only), 'the original only has one in its chorus').toContain('the original has no delay, and yours has. If that isn\'t on purpose, switch yours off there')
    const band = (kind: Band['kind'], freq = 1000, gain = 0): Band => ({ kind, freq, gain, bw: 1 })
    const lows = withCuts(judge(report({}, { odd: [{ ...odd('Verse', 'tone', -12), fit }] }), 'eq'), [band('high cut')], [band('high cut'), band('low cut')])
    expect([lows.word, lows.song?.word], 'and still names it where the song lacks a low cut').toEqual(['Not in the Verse', 'Muddy'])
    const dull = { status: 'fix' as const, word: 'Dull', near: true }
    expect(withCuts(dull, [band('low shelf', 300, 12)], [band('high shelf', 5000, 5)]), 'where meek wants no cut, core has the word').toBe(dull)
    expect(withCuts(dull, [band('high cut')], [band('high cut'), band('low cut')]).near, 'without a cut that meek wants, nothing is close').toBe(false)
    expect(['Pre-Chorus', 'The Drop', 'サビ', 'A', 'Verse 1'].map((name) => said(report({}, { odd: [odd(name, 'width', 9)] }))[0])).toEqual([
      'Not in the Pre-Chorus',
      'Not in The Drop',
      'Not in サビ',
      'Not in A',
      'Not in Verse 1',
    ])
  })

  it('only holds against your render what it had too much of to begin with', () => {
    const bare = (off: Record<string, number>, unit: Unit) => judge(report(off), unit)
    const [squashed, uneven] = [bare({ micro: -3 }, 'comp'), bare({ micro: 3 }, 'comp')]
    const [wet, long, dry] = [bare({ tail_early: 8 }, 'room'), bare({ tail_rt60: 4 }, 'room'), bare({ tail_early: -70 }, 'room')]
    expect([inRender(squashed, squashed), inRender(long, wet)]).toEqual([true, true])
    expect([inRender(uneven, squashed), inRender(dry, wet), inRender(uneven, uneven), inRender(bare({}, 'room'), wet)]).toEqual([false, false, false, false])
  })

  it('adds what no unit here can do, only when it is needed', () => {
    expect(tips(report()).level).toEqual([])
    expect(tips(report({ sib_peak: 4, presence_p10: -3 })).level).toEqual([
      'De-ess: your esses are 4 dB hotter.',
      "Duck the music's 1–5 kHz under the voice: it gets buried by 3 dB.",
    ])
    expect(tips(report({ sib_peak: -4, presence_p10: 3 })).level).toEqual([])
  })

  it('says which note a delay repeats on, if it is on one', () => {
    const echo = (note: string) => report({}, { delay: { orig: { ms: 370, note, level: -10, feedback: -8 }, yours: null, status: 'fix', advice: '' } })
    expect(tips(echo('dotted 1/8 at 120 BPM')).delay).toEqual(['Synced to the song: dotted 1/8 at 120 BPM.'])
    expect(tips(echo('free time (0.46 beats at 120 BPM)')).delay).toEqual([])
    expect(tips(report()).delay).toEqual([])
    const music = echo('1/8 at 120 BPM')
    expect(tips({ ...music, delay: { ...music.delay, status: 'unknown' } }).delay, 'it may be the music').toEqual([])
  })

  it('gives a low cut that leaves your lowest note alone', () => {
    expect(tips(report()).eq).toEqual(['Low cut: safe up to 180 Hz for your lowest note.'])
    const silent = report()
    expect(tips({ ...silent, voice: { ...silent.voice, highpass: null } }).eq).toEqual([])
    expect(tips(report(), [{ kind: 'low cut', freq: 450, gain: 0, bw: 1 }]).eq, 'nor where meek asks for one itself').toEqual([])
  })
})
