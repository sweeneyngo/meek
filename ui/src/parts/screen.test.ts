import { describe, expect, it } from 'vitest'
import { PAINTS } from './paints'
import { DITHERS, Screen } from './screen'
import { THEMES } from './themes'

const signal = THEMES[0].colors
const small = (w: number, h: number) => new Screen(w, h, signal, 'bayer')
/** Where the dots are, row by row. */
const drawn = ({ dots, w }: Screen) => Array.from({ length: dots.length / w }, (_, y) => Array.from(dots.slice(y * w, (y + 1) * w), (v) => (v === 0 ? '.' : '#')).join(''))

describe('a screen of dots', () => {
  it('keeps a color the way an image does: red first, and nothing seen through', () => {
    const screen = small(1, 1)
    screen.dot(0, 0, 'you')
    expect([...new Uint8Array(screen.dots.buffer)]).toEqual([0xff, 0x4a, 0x14, 0xff])
  })

  it('leaves out what is over the edge, instead of drawing it on the other side', () => {
    const screen = small(3, 2)
    screen.dot(3, 0, 'ink')
    screen.dot(-1, 1, 'ink')
    screen.dot(1, 2, 'ink')
    expect(drawn(screen)).toEqual(['...', '...'])
  })

  it('draws a steep line without gaps, going up and going down', () => {
    const screen = small(4, 5)
    screen.line([4, 0, 0, 3], 'original')
    expect(drawn(screen)).toEqual(['.##.', '.#.#', '.#.#', '.#.#', '#...'])
  })

  it('weaves a shade from as many dots as the shade is strong', () => {
    const lit = (shade: number) => {
      const screen = small(8, 8)
      screen.box({ x: 0, y: 0, w: 8, h: 8 }, 'you', shade)
      return screen.dots.filter((v) => v !== 0).length
    }
    expect([lit(0), lit(0.25), lit(0.5), lit(1)]).toEqual([0, 16, 32, 64])
  })

  it('draws grids that leave room for what is over them', () => {
    const screen = small(7, 4)
    screen.row(0, 'line')
    screen.column(6, 'line', 2)
    expect(drawn(screen)).toEqual(['.#..#..', '......#', '.......', '......#'])
  })
})

it('every weave has a full range of shades', () => {
  for (const [name, needs] of Object.entries(DITHERS)) {
    const all = Array.from({ length: 64 }, (_, i) => needs(i % 8, Math.floor(i / 8)))
    expect(all.every((v) => v >= 0 && v < 1), name).toBe(true)
    expect(Math.max(...all) - Math.min(...all), name).toBeGreaterThan(0.7)
  }
})

it.each([...PAINTS])('the picture %s shows you and the original at any size', (_, { paint, label }) => {
  expect(label).not.toBe('')
  for (const [w, h] of [[300, 56], [40, 20]] as const) {
    const screen = small(w, h)
    paint(screen)
    const has = (color: 'you' | 'original') => {
      const one = small(1, 1)
      one.dot(0, 0, color)
      return screen.dots.includes(one.dots[0] ?? 0)
    }
    expect([has('you'), has('original')]).toEqual([true, true])
  }
})
