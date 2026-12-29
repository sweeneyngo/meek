import { describe, expect, it } from 'vitest'
import { Screen } from './screen'
import { type Color, THEMES } from './themes'
import { LEVELS, fileOf, momentsOf, songOf, voicesOf } from './voices'

const { colors } = THEMES[0]
/** The original at 20 dB all the way. Yours is as loud in the first half, and 12 dB quieter in the second. */
const voices = voicesOf({ orig: Array.from({ length: 100 }, () => 20), yours: Array.from({ length: 100 }, (_, i) => (i < 50 ? 20 : 8)) })
/** How high 0 dB and -12 dB are in a picture. */
const [zero = 0, quiet = 0] = LEVELS.map(({ at }) => at)
const first = { from: 0, to: 0.5 }
const second = { from: 0.5, to: 1 }

function drawn(paint: (screen: Screen) => void, w = 40, h = 34) {
  const screen = new Screen(w, h, colors, 'bayer')
  const lit = new Screen(1, 1, colors, 'bayer')
  paint(screen)
  return (color: Color, { from, to }: { from: number; to: number }, top = 0, bottom = h) => {
    lit.dot(0, 0, color)
    let count = 0
    for (let y = top; y < bottom; y++) for (let x = Math.round(from * w); x < to * w; x++) if (screen.dots[y * w + x] === lit.dots[0]) count += 1
    return count
  }
}

describe('two voices', () => {
  it('are measured from the loud words of the original, which are at 0 dB', () => {
    expect(voices.original(first)).toBeCloseTo(zero)
    expect(voices.you(first)).toBeCloseTo(zero)
    expect(voices.you(second)).toBeCloseTo(quiet)
    const shy = voicesOf({ orig: [20, 20, 20, 20], yours: [8, 8, 8, 8] })
    expect(shy.you(first), 'a voice that is quieter all the way').toBeCloseTo(quiet)
  })

  it('stay in the picture, however loud or quiet they are', () => {
    const wild = voicesOf({ orig: [...Array.from({ length: 18 }, () => 20), 90, -120], yours: null })
    expect([wild.original({ from: 0.9, to: 0.95 }), wild.original({ from: 0.95, to: 1 }), wild.you(first)]).toEqual([1, 0, 0])
  })
})

describe('the song', () => {
  const strip = (change: Partial<Parameters<typeof songOf>[1]> = {}) => drawn(songOf(voices, { ear: 'you', cuts: [0.5], ...change }))

  it('has the original above the middle and you below it', () => {
    const count = strip()
    const whole = { from: 0, to: 1 }
    expect([count('original', whole, 0, 17) > 0, count('original', whole, 17), count('you', whole, 0, 17), count('you', whole, 17) > 0]).toEqual([true, 0, 0, true])
    expect(count('you', second), 'the quieter half is lower').toBeLessThan(count('you', first))
  })

  it('makes the voice you hear stand out', () => {
    const [yours, theirs] = [strip(), strip({ ear: 'original' })]
    expect(yours('you', first)).toBeGreaterThan(theirs('you', first))
    expect(theirs('original', first)).toBeGreaterThan(yours('original', first))
  })

  it('dims what is outside the part that repeats', () => {
    const [all, one] = [strip(), strip({ repeats: first })]
    expect(one('original', first)).toBe(all('original', first))
    expect(one('original', second)).toBeLessThan(all('original', second))
  })
})

describe('the close-up', () => {
  it('are bars as high as you are loud, with the original as a line over them', () => {
    const count = drawn(momentsOf(voices, { from: 0, to: 1 }, 'you'))
    const middle = Math.round(34 * (1 - quiet))
    expect(count('you', second, 0, middle)).toBe(0)
    expect(count('you', second, middle)).toBeGreaterThan(0)
    expect(count('you', first, 0, middle)).toBeGreaterThan(0)
    expect(count('original', second, 0, middle), 'a bar is 4 dots wide, and the line 2 high').toBe(4 * 4 * 2)
    expect(count('original', second, middle)).toBe(0)
  })

  it('show only their stretch of the song', () => {
    const [little, much] = [second, first].map((stretch) => drawn(momentsOf(voices, stretch, 'you'))('you', { from: 0, to: 1 }))
    expect(little).toBeLessThan(much ?? 0)
  })
})

describe('a file', () => {
  it('has its music all through, and the voice over it only where somebody sings', () => {
    const music = Array.from({ length: 100 }, () => -12)
    const voice = music.map((db, i) => (i < 50 ? db : -90))
    const count = drawn(fileOf({ music, voice, color: 'original' }))
    expect([count('dim', second) > 0, count('original', first) > count('dim', first), count('original', second)]).toEqual([true, true, 0])
    expect(drawn(fileOf({ voice, color: 'you' }))('dim', first), 'a voice alone has none').toBe(0)
  })
})
