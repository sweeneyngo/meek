import type { Given } from './part'
import { PARTS } from './library'
import { THEMES } from './themes'
import { PAIRS } from './typefaces'

/** One line of a drawing, with the lines that go inside it. `given` is what its part gets. */
export type Drawn = { at: number; word: string; rest: string; given: Given; inside: Drawn[] }
export type Drawing = { drawn: Drawn[]; wrong: string[]; theme: string; faces: string }

/** Words for the whole drawing, as on meek's command line. */
const WHOLE = new Map<string, { sets: 'theme' | 'faces'; names: string[] }>([
  ['theme', { sets: 'theme', names: THEMES.map(({ name }) => name) }],
  ['font', { sets: 'faces', names: PAIRS.map(({ name }) => name) }],
])
/** Lines that aren't parts: things side by side, and some text. */
const PLAIN = ['row', 'note']
/** Words that no part can be called. */
export const TAKEN: readonly string[] = [...PLAIN, ...WHOLE.keys()]
const holds = (word: string) => word === 'row' || PARTS.get(word)?.holds === true

type Written = { at: number; indent: number; word: string; rest: string }

/** The lines that say something. */
function writtenIn(text: string): Written[] {
  return text.split('\n').flatMap((line, at) => {
    const said = line.trim()
    const word = said.split(/\s/, 1).join('')
    if (word === '' || word.startsWith('#')) return []
    return { at, indent: line.length - line.trimStart().length, word, rest: said.slice(word.length).trim() }
  })
}

/** Lines that are further in go under the one before them. */
function nest(lines: readonly Written[]) {
  const tops: (Written & { under: Written[] })[] = []
  for (const line of lines) {
    const last = tops.at(-1)
    if (last && line.indent > last.indent) last.under.push(line)
    else tops.push({ ...line, under: [] })
  }
  return tops
}

/** What a line gives its part, or what is wrong with it. */
function read(word: string, rest: string): Given | string {
  if (PLAIN.includes(word)) return {}
  const names = WHOLE.get(word)?.names
  if (names) return names.includes(rest) ? {} : `${word} ${names.join(', ')}`
  const part = PARTS.get(word)
  if (!part) return `no part called "${word}". There are ${[...PARTS.keys(), ...PLAIN].join(', ')}`
  const given = part.read(rest)
  return typeof given === 'string' ? `try "${given}"` : given
}

function draw(lines: readonly Written[], drawing: Drawing): Drawn[] {
  return nest(lines).flatMap(({ at, word, rest, under }) => {
    const [given, whole, lost] = [read(word, rest), WHOLE.get(word), holds(word) ? undefined : under[0]]
    if (typeof given === 'string') drawing.wrong.push(`line ${at + 1}: ${given}`)
    else if (whole) drawing[whole.sets] = rest
    if (lost) drawing.wrong.push(`line ${lost.at + 1}: ${word} holds no other lines`)
    const inside = lost ? [] : draw(under, drawing)
    return typeof given === 'string' || whole ? [] : { at, word, rest, given, inside }
  })
}

/** Reads a drawing: what every line draws, and what is wrong with those that draw nothing. */
export function readDrawing(text: string): Drawing {
  const drawing: Drawing = { drawn: [], wrong: [], theme: '', faces: '' }
  drawing.drawn = draw(writtenIn(text), drawing)
  return drawing
}

/** The same text after something was picked by hand in what a line drew. */
export function afterPick(text: string, { at, word, rest }: Drawn, picked: unknown): string {
  const [lines, write] = [text.split('\n'), PARTS.get(word)?.write]
  const line = lines[at]?.trimEnd()
  if (!write || line === undefined) return text
  return lines.with(at, line.slice(0, line.length - rest.length) + write(rest, picked)).join('\n')
}
