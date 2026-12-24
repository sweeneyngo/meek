import type { Color, Colors } from './themes'
import { COLORS } from './themes'

// prettier-ignore
const EIGHT = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
]
const FOUR = [12, 5, 6, 13, 4, 0, 1, 7, 11, 3, 2, 8, 15, 10, 9, 14]

/** What shades are woven from: how much a shade needs at each spot for its dot to be lit. */
export const DITHERS = {
  bayer: (x: number, y: number) => ((EIGHT[(y & 7) * 8 + (x & 7)] ?? 0) + 0.5) / 64,
  dots: (x: number, y: number) => ((FOUR[(y & 3) * 4 + (x & 3)] ?? 0) + 0.5) / 16,
  lines: (x: number, y: number) => ((y & 3) * 2 + (x & 1) + 0.5) / 8,
  noise: (x: number, y: number) => {
    const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
    return s - Math.floor(s)
  },
}
export type Dither = keyof typeof DITHERS

type Box = { x: number; y: number; w: number; h: number }

/** A color the way an image keeps it. */
function pixelOf(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0
}

/**
 * A small screen of square dots, shown enlarged. In every picture, `you` is a filled shape, `original` a line over it,
 * `ink` what a block does, and `line` the grid.
 */
export class Screen {
  readonly dots: Uint32Array<ArrayBuffer>
  private readonly pixels: Map<Color, number>

  constructor(
    readonly w: number,
    readonly h: number,
    colors: Colors,
    private readonly dither: Dither,
  ) {
    this.dots = new Uint32Array(w * h)
    this.pixels = new Map(COLORS.map((name) => [name, pixelOf(colors[name])]))
  }

  /** Lights one dot. */
  dot(x: number, y: number, color: Color) {
    const [i, j] = [Math.floor(x), Math.floor(y)]
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return
    this.dots[j * this.w + i] = this.pixels.get(color) ?? 0
  }

  /** Fills a box. A `shade` below 1 is woven from dots. */
  box({ x, y, w, h }: Box, color: Color, shade = 1) {
    for (let j = Math.floor(y); j < y + h; j++) {
      for (let i = Math.floor(x); i < x + w; i++) if (shade > DITHERS[this.dither](i, j)) this.dot(i, j, color)
    }
  }

  /** Draws a line from one height per column, without gaps where it is steep. */
  line(heights: readonly number[], color: Color) {
    heights.forEach((height, x) => {
      const [now, before] = [Math.round(height), Math.round(heights[x - 1] ?? height)]
      const [from, to] = [before < now ? before + 1 : now, before > now ? before - 1 : now]
      for (let y = from; y <= to; y++) this.dot(x, y, color)
    })
  }

  /** A dotted line across, for grids. */
  row(y: number, color: Color, every = 3) {
    for (let x = 1; x < this.w; x += every) this.dot(x, y, color)
  }

  /** A dotted line down. */
  column(x: number, color: Color, every = 3) {
    for (let y = 1; y < this.h; y += every) this.dot(x, y, color)
  }
}

export type Paint = (screen: Screen) => void
