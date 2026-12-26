import { expect, it } from 'vitest'
import type { Gap } from '../types'
import { CENTERS, across } from '../pictures'
import { tonePaint } from './curves'
import { Screen } from './screen'
import { THEMES } from './themes'

const colors = THEMES[0].colors

it('weaves in grey what meek leaves of a tone, where it leaves it, and nothing else', () => {
  /** The columns with grey in them, for a take without its treble. meek's shelf brings back a part of it. */
  const grey = (left: Gap | null) => {
    const screen = new Screen(120, 80, colors, 'bayer')
    const orig = CENTERS.map(() => -10)
    const bands = [{ kind: 'high shelf' as const, freq: 4000, gain: 4, bw: 1 }]
    const fit = { top_hz: 16000, before: 6, after: 4, bands, by_band: [], left }
    tonePaint({ orig, yours: orig.map((x, i) => ((CENTERS[i] ?? 0) < 4000 ? x : x - 12)), floor: 300, bands: [], meek: [], fit })(screen)
    const dim = new Screen(1, 1, colors, 'bayer')
    dim.dot(0, 0, 'dim')
    return [...new Set([...screen.dots].flatMap((dot, i) => (dot === dim.dots[0] ? [i % screen.w] : [])))].toSorted((a, b) => a - b)
  }
  const columns = grey({ from: 4000, to: null, db: -8 })
  const from = across(4000, 120)
  expect(columns.length).toBeGreaterThan(10)
  expect(columns[0]).toBeGreaterThanOrEqual(Math.floor(from))
  expect(grey(null)).toEqual([])
})
