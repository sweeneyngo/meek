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

/** `hear original [you] dry`, or `how close: loose, [close enough], exact` when a label or a choice has several words. */
export function readChoices(rest: string, about = false): Choices | null {
  const head = headOf(rest)
  const body = rest.slice(head.length)
  const items = about || body.includes(',') ? body.split(',').map((text) => text.trim()) : inWords(body)
  const choices = items.filter((text) => text !== '').map((text) => readChoice(text, about))
  const label = head.replace(/:$/, '')
  return label === '' || choices.length === 0 ? null : { label, items: choices }
}

/** The same line with another choice in brackets. */
export function writeChoices(rest: string, picked: unknown, about = false): string {
  const items = readChoices(rest, about)?.items.map((one) => ({ ...one, isOn: one.name === picked }))
  if (!items) return rest
  const needsCommas = about || rest.includes(',') || items.some(({ name }) => name.includes(' '))
  return `${headOf(rest)} ${items.map(writeChoice).join(needsCommas ? ', ' : ' ')}`
}
