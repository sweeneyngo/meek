/** What a part is given, by name. */
export type Given = Record<string, unknown>

/** What the parts page and a typed line know about a part. It stands in the part's own file, as `part`. */
export type Part = {
  /** What it is for, in one sentence. */
  about: string
  /** Lines that show it, to start from. */
  start: string
  /** What the rest of its line gives it, or a line that would work. */
  read: (rest: string) => Given | string
  /** The rest of its line after something was picked by hand. */
  write?: (rest: string, picked: unknown) => string
  /** The lines under it go inside. */
  holds?: true
  /** It takes the whole width. */
  isWide?: true
}

export type Choice = { name: string; about: string; isOn: boolean }
export type Choices = { label: string; items: Choice[] }

/** `[amber]` is chosen, `amber` isn't. With `about`, what stands after a name says what it is for. */
function readChoice(text: string, about: boolean): Choice {
  const [, inside, after = ''] = /^\[(.+?)\]\s*(.*)$/.exec(text) ?? []
  if (inside !== undefined) return { name: inside, about: after, isOn: true }
  const [, first = text, rest = ''] = (about ? /^(\S+)\s+(.*)$/ : /^(.*)()$/).exec(text) ?? []
  return { name: first, about: rest, isOn: false }
}

const writeChoice = ({ name, about, isOn }: Choice) => `${isOn ? `[${name}]` : name}${about === '' ? '' : ` ${about}`}`

/** What stands before the first colon or, without one, the first word. */
const labelOf = (rest: string) => rest.split(rest.includes(':') ? ':' : /\s/, 1).join('')

/** `hear original [you] dry`, or `how close: loose, [close enough], exact` when a label or a choice has several words. */
export function readChoices(rest: string, about = false): Choices | null {
  const label = labelOf(rest)
  const body = rest.slice(label.length).replace(/^:/, '')
  const items = body.split(about || body.includes(',') ? ',' : /\s/).map((text) => text.trim())
  const choices = items.filter((text) => text !== '').map((text) => readChoice(text, about))
  return label === '' || choices.length === 0 ? null : { label, items: choices }
}

/** The same line with another choice in brackets. */
export function writeChoices(rest: string, picked: unknown, about = false): string {
  const read = readChoices(rest, about)
  if (!read) return rest
  const items = read.items.map((one) => writeChoice({ ...one, isOn: one.name === picked }))
  return `${read.label}${rest.includes(':') ? ':' : ''} ${items.join(rest.includes(',') ? ', ' : ' ')}`
}
