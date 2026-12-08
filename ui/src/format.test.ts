import { describe, expect, it } from 'vitest'
import { SONG_NAME, clock, fileExt, hz, num, signed, stamp } from './format'

describe('format', () => {
  it('prints numbers with a true minus and a dash for missing values', () => {
    expect(num(-3.04)).toBe('−3.0')
    expect(num(null)).toBe('–')
    expect(num(Number.NaN)).toBe('–')
    expect(signed(2)).toBe('+2.0')
    expect(signed(-0.04)).toBe('0.0')
    expect(signed(-1.25, 1)).toBe('−1.3')
  })

  it('stamps never print 60 seconds', () => {
    expect(stamp(59.96)).toBe('1:00.0')
    expect(stamp(75.25)).toBe('1:15.3')
    expect(stamp(5)).toBe('0:05.0')
    expect(clock(89.6)).toBe('1:30')
  })

  it('names frequencies the way an EQ does', () => {
    expect(hz(315)).toBe('315 Hz')
    expect(hz(3150)).toBe('3.2 kHz')
    expect(hz(2000)).toBe('2 kHz')
    expect(hz(12500)).toBe('13 kHz')
  })

  it('keeps a safe extension for uploads', () => {
    expect(fileExt('mix.final.WAV')).toBe('wav')
    expect(fileExt('noext')).toBe('wav')
    expect(fileExt('a.b/../x')).toBe('wav')
  })

  it('accepts the song names the server accepts', () => {
    expect(SONG_NAME.test('Snow halation (TV size)')).toBe(true)
    expect(SONG_NAME.test('スノハレ')).toBe(true)
    expect(SONG_NAME.test('../etc')).toBe(false)
    expect(SONG_NAME.test('a/b')).toBe(false)
    expect(SONG_NAME.test('')).toBe(false)
  })
})
