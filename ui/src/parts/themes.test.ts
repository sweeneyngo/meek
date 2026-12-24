import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Color, type Colors, THEMES, contrast, cssOfColors, isDark, luma, themeOf } from './themes'

/** Some text, what it stands on, and how well it has to read there. */
const READS: [Color, Color, number][] = [
  ['ink', 'bg', 7],
  ['dim', 'bg', 4.5],
  ['you', 'bg', 4.5],
  ['original', 'bg', 4.5],
  ['ink', 'low', 4.5],
  ['dim', 'low', 4.5],
  ['you', 'low', 4.5],
  ['original', 'low', 4.5],
  ['bg', 'you', 4.5],
  ['bg', 'ink', 4.5],
  ['bg', 'dim', 4.5],
  ['ink', 'line', 4.5],
  ['on-bar', 'bar', 4.5],
  ['bar', 'bg', 3],
  ['line', 'bg', 1.5],
]

const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)

/** How different two colors look, in OKLab. */
function apart(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r = 0, g = 0, blue = 0] = [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)))
    const [l, m, s] = [Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * blue), Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * blue), Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * blue)]
    return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s]
  }
  const [x, y] = [lab(a), lab(b)]
  return Math.hypot(...x.map((v, i) => v - (y[i] ?? 0)))
}

const unreadable = (colors: Colors) => READS.filter(([text, ground, least]) => contrast(colors[text], colors[ground]) < least).map(([text, ground]) => `${text} on ${ground}`)

describe('every theme', () => {
  it.each(THEMES.map(({ name, colors }) => [name, colors]))('can be read everywhere: %s', (_, colors) => {
    expect(unreadable(colors)).toEqual([])
  })

  it.each(THEMES.map(({ name, colors }) => [name, colors]))('keeps you and the original apart, also in gray: %s', (_, { you, original, ink }) => {
    expect(Math.min(apart(you, original), apart(you, ink), apart(original, ink))).toBeGreaterThanOrEqual(0.12)
    expect(contrast(you, original)).toBeGreaterThanOrEqual(1.2)
  })

  it('has the colors of the style guide', () => {
    const read = (file: string) => readFileSync(new URL(`../../../docs/style-guide/prototype/${file}`, import.meta.url), 'utf8')
    // eslint-disable-next-line no-new-func, typescript/no-implied-eval -- the prototype is plain scripts, not modules
    const guide: unknown = new Function(`${read('model.js')}\n${read('look.js')}\nreturn THEMES.map(([name, mood, { orig, onbar, ...rest }]) => ({ name, mood, colors: { ...rest, original: orig, 'on-bar': onbar } }))`)()
    const lower = (value: unknown): unknown => JSON.parse(JSON.stringify(value).toLowerCase())
    expect(THEMES).toEqual(lower(guide))
  })
})

describe('a color', () => {
  it('is as light as people see it', () => {
    expect([luma('#000000'), luma('#ffffff')]).toEqual([0, 1])
    expect(luma('#00ff00')).toBeGreaterThan(luma('#ff0000'))
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21)
    expect(contrast('#777777', '#777777')).toBe(1)
  })

  it('reaches the page under its own name', () => {
    const signal = themeOf('signal')?.colors
    expect(signal && cssOfColors(signal)).toMatchObject({ '--you': '#ff4a14', '--original': '#38b6e8', '--on-bar': '#0e0c0c' })
  })
})

it('knows which themes are dark, so that the browser’s own parts fit', () => {
  expect(THEMES.filter(({ colors }) => !isDark(colors)).map(({ name }) => name)).toEqual(['day', 'paper', 'lcd'])
})
