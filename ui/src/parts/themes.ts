/** The nine colors everything in the new look is drawn in. Each is a CSS variable too, such as `--on-bar`. */
export const COLORS = ['bg', 'low', 'line', 'dim', 'ink', 'you', 'original', 'bar', 'on-bar'] as const
export type Color = (typeof COLORS)[number]
export type Colors = Record<Color, string>
export type Theme = { name: string; mood: string; colors: Colors }

type Rgb = [number, number, number]

function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

/** The color `k` of the way from one to another. */
function between(from: string, to: string, k: number): string {
  const [a, b] = [rgbOf(from), rgbOf(to)]
  const mixed = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
  return `#${mixed.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

const linear = (v: number) => (v <= 10.31475 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4)

/** How light a color is, from 0 to 1. */
export function luma(hex: string): number {
  const [r, g, b] = rgbOf(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** How well one color reads on another, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luma(a) + 0.05, luma(b) + 0.05]
  return Math.max(x, y) / Math.min(x, y)
}

export const isDark = ({ bg }: Colors) => luma(bg) < 0.18

/** The screen, the text, you, the original and the frames. */
type Five = [bg: string, ink: string, you: string, original: string, bar: string]

/** The other four follow from the five: a step up from the screen, quiet lines, second-rank text, and text on frames. */
function derive([bg, ink, you, original, bar]: Five): Colors {
  const low = between(bg, ink, 0.06)
  let [dim, line] = [0.66, 0.45]
  while (dim < 1 && contrast(between(bg, ink, dim), low) < 4.8) dim += 0.02
  while (line > 0.2 && contrast(ink, between(bg, bar, line)) < 4.6) line -= 0.01
  const onBar = contrast(bg, bar) >= contrast(ink, bar) ? bg : ink
  return { bg, low, line: between(bg, bar, line), dim: between(bg, ink, dim), ink, you, original, bar, 'on-bar': onBar }
}

const theme = (name: string, mood: string, five: Five, own: Partial<Colors> = {}): Theme => ({ name, mood, colors: { ...derive(five), ...own } })

/** To add one, add a line here. The tests say whether everything can be read in it. */
export const THEMES: readonly [Theme, ...Theme[]] = [
  theme('signal', 'warm black, hot red, cold blue', ['#0e0c0c', '#f1ece6', '#ff4a14', '#38b6e8', '#f0420d'], { low: '#1b1716', line: '#74260f', dim: '#a79f99' }),
  theme('darkroom', 'everything under a red lamp', ['#140405', '#ff9c8c', '#fff0dc', '#e8483a', '#e8483a']),
  theme('sodium', 'a street lamp at night', ['#100a02', '#ffe9bf', '#ffa51f', '#6e9dff', '#f59a14']),
  theme('rust', 'cream and oxide', ['#1a0e09', '#f6e6cf', '#ff8a4c', '#84cdbc', '#d9692f']),
  theme('amber', 'one amber tube', ['#0b0703', '#ffb54a', '#fff3df', '#e0702a', '#c98832']),
  theme('phosphor', 'one green tube', ['#040d07', '#7cf5a2', '#ffc34a', '#62c6f0', '#55ab74']),
  theme('ice', 'cold glass, yellow marks', ['#060b0d', '#c9f0f5', '#ffd93b', '#58b4ff', '#82aab1']),
  theme('cobalt', 'blue frames, orange voice', ['#060a1c', '#e4eaff', '#ff7a45', '#8fbaff', '#4c7bff']),
  theme('blue', 'a blue screen', ['#0a1966', '#f0f3ff', '#ffe24d', '#7acbff', '#aeb8f2'], { low: '#10217a', line: '#4a5dbb', dim: '#aeb8f2' }),
  theme('violet', 'pink voice, violet frames', ['#0f0818', '#f0e6ff', '#ff6fa8', '#9db0ff', '#b06bff']),
  theme('dusk', 'soft plum and coral', ['#15111c', '#f5eae6', '#ff8577', '#84c5e6', '#c58cd9']),
  theme('acid', 'black and lime', ['#0a0d04', '#f0f6dc', '#c8ff2e', '#a3a0ff', '#b4f01e']),
  theme('cga', 'four colors, 1981', ['#000000', '#ffffff', '#ff55ff', '#55ffff', '#ff55ff'], { low: '#1c1c1c', line: '#aa00aa', dim: '#aaaaaa' }),
  theme('bone', 'one ink, one red', ['#0b0b0a', '#e9e4d4', '#ff5a3c', '#93b4c4', '#a6a294']),
  theme('moss', 'field radio', ['#0c100a', '#e6ecd8', '#f5c542', '#74b4cc', '#8db356']),
  theme('day', 'the first one, lights on', ['#f1ede4', '#171210', '#be2705', '#0b4f80', '#be2705']),
  theme('paper', 'a printed manual', ['#e7e1d0', '#15130e', '#a8230e', '#164a6b', '#15130e'], { low: '#d9d2be', line: '#8f8872', dim: '#595446' }),
  theme('lcd', 'a pocket calculator', ['#b7c2a0', '#141a10', '#841c0c', '#142f60', '#2a3322']),
]

export const themeOf = (name: string) => THEMES.find((one) => one.name === name)
export const cssOfColors = (colors: Colors) => Object.fromEntries(COLORS.map((name) => [`--${name}`, colors[name]]))
