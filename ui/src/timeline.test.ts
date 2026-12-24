import { describe, expect, it } from 'vitest'
import { partsOf, pieceAt, piecesOf, timesOf } from './timeline'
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
})

describe('the close-up', () => {
  const pieces = piecesOf(song)

  it('goes through the parts with singing in them, and a line belongs where most of it is', () => {
    expect(names(pieces)).toEqual(['verse', 'chorus.1', 'chorus.2'])
  })

  it('shows what comes next while nobody sings, and the last part after the last line', () => {
    expect([0, 0.05, 0.1, 0.299, 0.3, 0.55, 0.79, 0.9, 1].map((at) => pieceAt(at, pieces).name)).toEqual([
      'verse', 'verse', 'verse', 'verse', 'chorus.1', 'chorus.2', 'chorus.2', 'chorus.2', 'chorus.2',
    ])
  })

  it('cuts a long part into even pieces of 40 seconds at most', () => {
    const long = piecesOf({ sections: [[0, 100, 'Verse', null]], phrases: [[0, 100, 0], [2, 4, 0], [90, 92, 0]], duration: 100 })
    expect(long.map(({ from, to }) => [from, to].map((at) => Math.round(at * 100)))).toEqual([[0, 33], [33, 67], [67, 100]])
  })

  it('shows all of a song that has no parts, or no singing', () => {
    expect(piecesOf({ sections: [], phrases: [], duration: 30 })).toEqual([{ name: 'song', from: 0, to: 1 }])
    expect(names(piecesOf({ ...song, phrases: [] }))).toHaveLength(6)
    expect(pieceAt(0.5, [])).toEqual({ name: 'song', from: 0, to: 1 })
  })

  it('has round times written along it, eight at most', () => {
    expect(timesOf({ from: 0.1, to: 0.3 }, 100).map(({ at, label }) => [at.toFixed(2), label])).toEqual([['0.00', '0:10'], ['0.25', '0:15'], ['0.50', '0:20'], ['0.75', '0:25']])
    expect(timesOf({ from: 0.071, to: 0.151 }, 100)[0]).toMatchObject({ label: '0:08' })
    for (const seconds of [3, 8, 16, 17, 40, 400]) expect(timesOf({ from: 0, to: 1 }, seconds).length).toBeLessThanOrEqual(8)
  })
})
