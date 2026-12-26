import { describe, expect, it } from 'vitest'
import { report } from './fixtures'
import type { Band, Fit, Odd, Report, Unit } from './types'
import { inRender, inSong, judge, redo, tips } from './verdict'

const word = (unit: Unit, r: Report) => judge(r, unit).word
const band = (kind: Band['kind'], freq = 1000, gain = 0): Band => ({ kind, freq, gain, bw: 1 })
/** One band is missing, unless it says otherwise. */
const heard = (by_band: [number, number][], change: Partial<Fit> = {}) =>
  report({}, { tone: { pitched: true, floor_hz: 300, fit: { top_hz: 16000, before: 3, after: 1, bands: [band('bell', 1000, 1)], by_band, ...change } } })

describe('verdict', () => {
  it('has nothing to say about a match', () => {
    for (const unit of ['eq', 'comp', 'room', 'delay', 'level'] as const) expect(judge(report(), unit)).toEqual({ status: 'ok', word: 'Match' })
  })

  it('names the part of your tone that is furthest off', () => {
    expect(word('eq', heard([[500, 1], [2000, 0], [8000, -7]]))).toBe('Dull')
    expect(word('eq', heard([[500, 1], [2000, 0], [8000, 7]]))).toBe('Harsh')
    expect(word('eq', heard([[500, 1], [2000, 7], [8000, -2]]))).toBe('Honky')
    expect(word('eq', heard([[500, 8], [2000, 7], [8000, -2]]))).toBe('Muddy')
    expect(word('eq', heard([[500, -6]]))).toBe('Thin')
    // A voice sung high has two bands down there. They stand out the most where the treble is missing, and nothing is wrong with them.
    const high: [number, number][] = [630, 794].map((hz) => [hz, 9])
    expect(word('eq', heard([...high, ...[5040, 6350, 8000, 10080].map((hz): [number, number] => [hz, -8])]))).toBe('Dull')
  })

  it('calls a tone off only where voices don’t differ that much, and never asks for what meek leaves', () => {
    const gap = (db: number) => ({ from: 4000, to: null, db })
    const says = (by: number, change: Partial<Fit> = {}) => {
      const { status, word: is, near } = judge(heard([[500, 0], [8000, by]], change), 'eq')
      return [is, status, near]
    }
    expect(says(-5), 'two voices do that, but there is an EQ to set').toEqual(['Close', 'fix', true])
    expect(says(-5, { off: gap(-8) }), 'half of it is set by hand').toEqual(['Dull', 'fix', false])
    expect(says(9), 'by hand, far past the original').toEqual(['Harsh', 'fix', false])
    // A cut may leave no number behind, and is never close.
    expect(says(-1, { bands: [band('high cut'), band('low cut')] })).toEqual(['Harsh', 'fix', false])
    expect(says(-1, { bands: [band('low cut')] })).toEqual(['Muddy', 'fix', false])
    expect([says(-3, { bands: [], left: gap(-3) }), says(-1, { bands: [], off: gap(-8) }), says(-1, { bands: [], off: null, left: null })]).toEqual([
      ['Set', 'ok', undefined],
      // By hand or with a cut, nothing is left of it.
      ['Match', 'ok', undefined],
      ['Match', 'ok', undefined],
    ])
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
