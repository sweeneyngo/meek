import { describe, expect, it } from 'vitest'
import { stamp } from './format'
import { partsOf, pieceAt, piecesOf, timesOf, within } from './timeline'
import type { Song } from './types'

const sections: Song['sections'] = [
  [0, 10, 'Intro', null],
  [10, 30, 'Verse', null],
  [30, 50, 'Chorus', null],
  [50, 60, 'Break', null],
  [60, 80, 'Chorus', null],
  [80, 100, 'Outro', null],
]
/** Two lines in the verse, and one in each chorus. The first one starts a little early. */
const phrases: Song['phrases'] = [[9.9, 14, 0], [16, 20, 0], [31, 40, 0], [61, 70, 0]]
const song = { sections, phrases, duration: 100 }
const names = (parts: readonly { name: string }[]) => parts.map(({ name }) => name)

describe('the parts of a song', () => {
  it('have a name each, with a number where there are several of a kind', () => {
    expect(names(partsOf(song))).toEqual(['intro', 'verse', 'chorus.1', 'break', 'chorus.2', 'outro'])
    expect(partsOf(song)[2]).toEqual({ name: 'chorus.1', from: 0.3, to: 0.5 })
  })

  it('are never called off, which is how a part is let go', () => {
    expect(names(partsOf({ sections: [[0, 5, 'Off', null], [5, 10, 'Verse', null]], duration: 10 }))).toEqual(['off.1', 'verse'])
  })
})

describe('a press on a picture', () => {
  it('goes to a time that a command can name, and never past its edges', () => {
    expect([3.33333, 0, -4].map((t) => within(t, [0, 10]))).toEqual([3.33, 0, 0])
    expect([10, 12, 9.999].map((t) => within(t, [0, 10]))).toEqual([9.99, 9.99, 9.99])
    for (const edge of [25.2, 25.204, 25.206, 47.123456]) {
      const [before, after] = [within(edge, [0, edge]), within(edge, [edge, 60])]
      expect(before < edge && after >= edge, String(edge)).toBe(true)
      expect([before, after].map(stamp)).toEqual([before, after].map((t) => `0:${t}`))
    }
  })
})

describe('the close-up', () => {
  const pieces = piecesOf(song)

  it('knows the parts with singing in them, and that a line starting a little early is not one', () => {
    expect(names(pieces.filter(({ isSung }) => isSung))).toEqual(['verse', 'chorus.1', 'chorus.2'])
  })

  it('shows what comes next while nobody sings, and the last part after the last line', () => {
    expect([0, 0.05, 0.1, 0.299, 0.3, 0.55, 0.79, 0.9, 1].map((at) => pieceAt(at, pieces).name)).toEqual([
      'verse', 'verse', 'verse', 'verse', 'chorus.1', 'chorus.2', 'chorus.2', 'chorus.2', 'chorus.2',
    ])
  })

  it('stays with a line that goes on into a part without another', () => {
    const late = piecesOf({ ...song, phrases: [[45, 51.5, 0], [61, 70, 0]] })
    expect([0.45, 0.51, 0.59, 0.6].map((at) => pieceAt(at, late).name)).toEqual(['chorus.1', 'break', 'break', 'chorus.2'])
  })

  it('counts a shout of less than half a second, also one that lies across two parts', () => {
    const sung = (start: number, end: number) => names(piecesOf({ ...song, phrases: [[start, end, 0]] }).filter(({ isSung }) => isSung))
    expect(sung(52, 52.4)).toEqual(['break'])
    expect(sung(49.7, 50.1)).toEqual(['chorus.1'])
    expect(sung(49, 50.4), 'a longer line that rings on a little').toEqual(['chorus.1'])
  })

  it('shows the part you repeat, sung or not', () => {
    expect([pieceAt(0.55, pieces, true).name, pieceAt(0.05, pieces, true).name, pieceAt(0.95, pieces, true).name]).toEqual(['break', 'intro', 'outro'])
  })

  it('cuts a long part into even pieces of 40 seconds at most', () => {
    const long = piecesOf({ sections: [[0, 100, 'Verse', null]], phrases: [[0, 100, 0], [2, 4, 0], [90, 92, 0]], duration: 100 })
    expect(long.map(({ from, to }) => [from, to].map((at) => Math.round(at * 100)))).toEqual([[0, 33], [33, 67], [67, 100]])
  })

  it('shows all of a song that has no parts, or no singing', () => {
    const whole = { name: 'song', from: 0, to: 1, isSung: true }
    expect(piecesOf({ sections: [], phrases: [], duration: 30 })).toEqual([whole])
    expect(piecesOf({ ...song, phrases: [] }).filter(({ isSung }) => isSung)).toHaveLength(6)
    expect(pieceAt(0.5, [])).toEqual(whole)
  })

  it('has round times written along it, eight at most', () => {
    expect(timesOf({ from: 0.1, to: 0.3 }, 100).map(({ at, label }) => [at.toFixed(2), label])).toEqual([['0.00', '0:10'], ['0.25', '0:15'], ['0.50', '0:20'], ['0.75', '0:25']])
    expect(timesOf({ from: 0.071, to: 0.151 }, 100)[0]).toMatchObject({ label: '0:08' })
    for (const seconds of [3, 8, 16, 17, 40, 400]) expect(timesOf({ from: 0, to: 1 }, seconds).length).toBeLessThanOrEqual(8)
  })
})
