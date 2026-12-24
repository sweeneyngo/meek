import type { Paint, Screen } from './screen'

/** One value for each column, from a function of the way across. */
const across = ({ w }: Screen, at: (u: number) => number) => Array.from({ length: w }, (_, x) => at(x / Math.max(1, w - 1)))
const bump = (u: number, at: number, wide: number) => Math.exp(-(((u - at) / wide) ** 2))

/** How strong a voice is from low to high. */
const voice = (u: number) => 0.62 * bump(u, 0.3, 0.2) + 0.42 * bump(u, 0.62, 0.22)
/** How loud its words are. */
const loud = (i: number) => 0.45 + 0.3 * Math.sin(i * 1.7) * Math.cos(i * 0.6)

const tone: Paint = (screen) => {
  const { h } = screen
  for (const part of [0.25, 0.5, 0.75]) screen.row(h * part, 'line')
  across(screen, voice).forEach((v, x) => screen.box({ x, y: h * (1 - v), w: 1, h: h * v }, 'you', 0.55))
  screen.line(across(screen, (u) => h * (1 - voice(u) - 0.16 * bump(u, 0.8, 0.14))), 'original')
  screen.line(across(screen, (u) => h * (0.5 - 0.2 * bump(u, 0.8, 0.14))), 'ink')
}

const words: Paint = (screen) => {
  const { w, h } = screen
  screen.row(h * 0.4, 'line')
  for (let i = 0; i * 5 + 3 < w; i++) {
    if (i % 9 > 6) continue
    const [yours, theirs] = [loud(i), 0.45 + (loud(i) - 0.45) / 3]
    screen.box({ x: i * 5, y: h * (1 - yours), w: 4, h: h * yours }, 'you', 0.55)
    screen.box({ x: i * 5, y: h * (1 - theirs), w: 4, h: 1 }, 'original')
  }
}

const time: Paint = (screen) => {
  const { w, h } = screen
  screen.box({ x: 0, y: h * 0.08, w: Math.max(2, w * 0.03), h }, 'ink')
  for (const n of [1, 2, 3]) screen.box({ x: w * 0.22 * n, y: h * (1 - 0.6 ** n), w: Math.max(2, w * 0.03), h }, 'you', 0.55)
  screen.line(across(screen, (u) => h * (1 - 0.8 * Math.exp(-u * 5))), 'original')
}

/** Pictures that are ready to use, by name, with what each one shows. */
export const PAINTS = new Map<string, { paint: Paint; label: string }>([
  ['tone', { paint: tone, label: 'A voice from low to high, and an EQ that lifts its top' }],
  ['words', { paint: words, label: 'How loud each word is, yours and the original’s' }],
  ['time', { paint: time, label: 'What a word leaves behind: three repeats and a reverb' }],
])
