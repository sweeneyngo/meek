import { describe, expect, it } from 'vitest'
import { SONG_NAME, clock, fileExt, hz, num, readTime, running, signed, songName, stamp } from './format'

describe('format', () => {
  it('prints numbers with a true minus and a dash for missing values', () => {
    expect(num(-3.04)).toBe('−3.0')
    expect(num(null)).toBe('–')
    expect(num(Number.NaN)).toBe('–')
    expect(signed(2)).toBe('+2.0')
    expect(signed(-0.04)).toBe('0.0')
    expect(signed(-1.25, 1)).toBe('−1.3')
  })

  it('tells the time in whole seconds, never 60 of them', () => {
    expect(clock(59.4)).toBe('0:59')
    expect(clock(59.6)).toBe('1:00')
    expect(clock(-3)).toBe('0:00')
  })

  it('runs a clock in tenths, always as wide', () => {
    expect([5.29, 59.99, 60, 725.5, -1].map(running)).toEqual(['0:05.2', '0:59.9', '1:00.0', '12:05.5', '0:00.0'])
  })

  it('writes a time for a command to a hundredth, and no longer than it needs to be', () => {
    expect([25, 25.2, 25.254, 59.999, 60, 725.05, 0.07, -1].map(stamp)).toEqual(['0:25', '0:25.2', '0:25.25', '1:00', '1:00', '12:05.05', '0:00.07', '0:00'])
  })

  it('reads every time that it writes, and just seconds', () => {
    for (let hundredths = 0; hundredths < 20000; hundredths += 7) expect(readTime(stamp(hundredths / 100))).toBe(hundredths / 100)
    expect(['7', '90.5', '0:05', '1:5', '1:75'].map(readTime)).toEqual([7, 90.5, 5, 65, 135])
    expect(['', 'home', '1:', ':5', '1:2:3', '-5', '5s', '.', '1.'].map(readTime)).toEqual(Array.from({ length: 9 }, () => null))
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

  it('names a song after its file, in a way the server accepts', () => {
    expect(songName('Night train.flac')).toBe('Night train')
    expect(songName('01. スノハレ [Hi-Res].wav')).toBe('01. スノハレ Hi-Res')
    expect(songName('.hidden/x: "y".mp3')).toBe('hidden x y')
    expect(songName(`${'long '.repeat(30)}.wav`)).toHaveLength(64)
    for (const file of ['a?b.wav', '…', 'no extension', 'ü'.repeat(99)]) {
      const name = songName(file)
      expect(name === '' || SONG_NAME.test(name), file).toBe(true)
    }
  })

  it('accepts the song names the server accepts', () => {
    expect(SONG_NAME.test('Snow halation (TV size)')).toBe(true)
    expect(SONG_NAME.test('スノハレ')).toBe(true)
    expect(SONG_NAME.test('../etc')).toBe(false)
    expect(SONG_NAME.test('a/b')).toBe(false)
    expect(SONG_NAME.test('')).toBe(false)
  })
})
