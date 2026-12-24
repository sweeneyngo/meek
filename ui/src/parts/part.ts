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
  const chosen = /^\[(?<name>.+?)\](?:\s+(?<about>.*))?$/.exec(text)?.groups
  if (chosen) return { name: chosen['name'] ?? '', about: chosen['about'] ?? '', isOn: true }
  const name = about ? text.split(/\s/, 1).join('') : text
  return { name, about: text.slice(name.length).trim(), isOn: false }
}

const writeChoice = ({ name, about, isOn }: Choice) => `${isOn ? `[${name}]` : name}${about === '' ? '' : ` ${about}`}`

/** The label ends at the first colon with a space after it, so that `4:1` is a choice. Without one, it is the first word. */
const headOf = (rest: string) => /^[^\s].*?:(?=\s|$)/.exec(rest)?.[0] ?? rest.split(/\s/, 1).join('')
/** Words, or brackets with everything in them. */
const inWords = (body: string) => body.match(/\[.+?\](?=\s|$)|\S+/g) ?? []

/** What a line says there is to choose from. */
function split(rest: string, about: boolean): Choices | null {
  const head = headOf(rest)
  const body = rest.slice(head.length)
  const items = about || body.includes(',') ? body.split(',').map((text) => text.trim()) : inWords(body)
  const choices = items.filter((text) => text !== '').map((text) => readChoice(text, about))
  const label = head.replace(/:$/, '')
  return label === '' || choices.length === 0 ? null : { label, items: choices }
}

/** The same line with another choice in brackets. */
function join(rest: string, items: readonly Choice[], picked: unknown, about: boolean): string {
  const needsCommas = about || rest.includes(',') || items.some(({ name }) => name.includes(' '))
  const written = items.map((one) => writeChoice({ ...one, isOn: one.name === picked }))
  return `${headOf(rest)} ${written.join(needsCommas ? ', ' : ' ')}`
}

/** A bracket on its own belongs to no name: `[off, on]` is not a choice between `[off` and `on]`. */
const isName = ({ name }: Choice) => !/[[\]]/.test(name.replace(/\[[^[\]]+\]/g, ''))

/** Whichever is picked, the new line has to say the same as before, with only that one chosen. */
function isLasting(rest: string, { label, items }: Choices, about: boolean): boolean {
  const only = (at: number) => ({ label, items: items.map((one, i) => ({ ...one, isOn: i === at })) })
  return items.every(({ name }, at) => JSON.stringify(split(join(rest, items, name, about), about)) === JSON.stringify(only(at)))
}

/**
 * `hear original [you] dry`, or `how close: loose, [close enough], exact` when a label or a choice has several words.
 * Nothing at all when a pick would turn the line into something else.
 */
export function readChoices(rest: string, about = false): Choices | null {
  const read = split(rest, about)
  const isFine = read && read.items.filter(({ isOn }) => isOn).length <= 1 && read.items.every(isName) && isLasting(rest, read, about)
  return isFine ? read : null
}

export function writeChoices(rest: string, picked: unknown, about = false): string {
  const read = readChoices(rest, about)
  return read ? join(rest, read.items, picked, about) : rest
}
