import { computed, ref, shallowRef } from 'vue'
import { createRecord } from './record'

/** Something to pick after a verb. With `takes`, that isn't all yet: `ratio` still needs a number. */
export type Choice = { name: string; about: string; takes?: string }

/** A key that stands for a command. The last line shows it by its name, with a few words. */
type Key = {
  key: string
  name: string
  text: string
  /** What comes after the verb. When the command takes something and this is missing, the line opens to pick it. */
  value?: () => string
  /** Whether it stands for this command right now. */
  isOn?: () => boolean
}

/** Something you can do on the page. Whatever you press, the keys and the line all run it. */
export type Command = {
  verb: string
  /** What comes after the verb, the way the list shows it: `<name>`. */
  takes?: string
  about: string
  /** What it does when nothing comes after it, for a verb that works both ways: `match` and `match <block>`. */
  alone?: string
  /** It takes a name that is on no list, so two spaces end it, and what came of it is only there to be read. */
  cuts?: boolean
  /** It can't be done by halves, so all that is typed is the name: a part of it may name something else. */
  whole?: boolean
  /** With this after it, it changes the sound, so there has to be a way back. */
  isStep?: (value: string) => boolean
  /** Runs before that way back is noted, for what has to come to its end first. */
  ahead?: (value: string) => void
  /** With this after it, nothing is left of the one right before it, as on the way across the song. The record then only keeps the last. */
  isPassing?: (value: string) => boolean
  /** What there is to pick from right now, and which one is in use. */
  choices?: () => readonly Choice[]
  now?: () => string | undefined
  /** Shows a choice before it is kept. What this answers with takes it off again. */
  try?: (name: string) => () => void
  /** What has to be done first, for as long as this can't work. */
  needs?: () => string | undefined
  /** Does it. When it can't, it answers with what works instead. `done` is what came of it, for the line to say instead of the command. When that takes a while, the line says the command or `meanwhile` until then, and goes on saying it if there is nothing to tell. `isNews` is for what you have to hear even after you have done something else. */
  run: (value: string) => string | { done: string | Promise<string | null>; meanwhile?: string; isNews?: boolean } | void
  keys?: readonly Key[]
}

/** What lets go of the one in use, where a name would stand. */
export const OFF = 'off'

/** A row of the list. Tab puts `fills` into the line. With a `value` it can run, and with neither it only helps. */
export type Hint = { command: Command; text: string; about: string; fills: string | null; value: string | null }

/** The wide letters of a Japanese keyboard are the same letters, and two spaces are as good as one. */
const tidy = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim()
export const plain = (text: string) => tidy(text).toLowerCase()

/** The verb and what comes after it, which is nothing at all until there is a space. */
function split(text: string): { verb: string; value: string | null } {
  const [, verb = '', value] = /^\s*(\S*)(?:\s(.*))?$/s.exec(text) ?? []
  return { verb: plain(verb), value: value ?? null }
}

/** How well a name fits: to the letter, in other letters, from its start, somewhere in it, or not at all. */
function rank(name: string, typed: string): number {
  if (name === typed) return 0
  // Capitals aside and nothing else, so that `night train` is not `Night  train`.
  if (name.toLowerCase() === typed.toLowerCase()) return 0.5
  const [all, some] = [plain(name), plain(typed)]
  if (all === some) return 1
  if (all.startsWith(some)) return 2
  return all.includes(some) ? 3 : Infinity
}
function bestFirst<T>(all: readonly T[], nameOf: (one: T) => string, typed: string): T[] {
  const ranked = all.map((one) => ({ one, at: rank(nameOf(one), typed) })).filter(({ at }) => at < Infinity)
  return ranked.toSorted((a, b) => a.at - b.at).map(({ one }) => one)
}

/** The name on a list that a text stands for, however it is written. */
function named(choices: readonly Choice[], text: string): Choice | undefined {
  const [best] = bestFirst(choices, ({ name }) => name, text)
  return best && rank(best.name, text) < 2 ? best : undefined
}

/** Whether all that follows the verb is what came of it, as in `undo  verb on`. Right before a value, two spaces are as good as one. */
function isResult({ takes, alone }: Command, choices: readonly Choice[], typed: string): boolean {
  if (!/^\s+\S/.test(typed)) return false
  const [first = ''] = tidy(typed).split(' ', 1)
  return takes === undefined || (alone !== undefined && bestFirst(choices, ({ name }) => name, first).length === 0)
}

/** What came of a command stands after two spaces, and is only there to be read. So a name ends there too. */
function fromStart(command: Command, choices: readonly Choice[], typed: string): string {
  if (isResult(command, choices, typed)) return ''
  const first = typed.trimStart().replace(/\s{2,}.*/s, '')
  const before = named(choices, first)
  if (before && before.takes === undefined) return before.name
  return tidy(command.cuts === true ? first : typed)
}

/** Only capitals may differ. */
const isName = (name: string, typed: string) => rank(name, typed) < 1

/** What a typed value stands for: a name on the list, or else the value itself. */
function meaning(command: Command, typed: string): string {
  const choices = command.choices?.() ?? []
  if (command.whole === true) {
    const all = typed.trim()
    const [best] = bestFirst(choices, ({ name }) => name, all)
    return best && isName(best.name, all) ? best.name : all
  }
  const whole = named(choices, typed)
  return whole ? whole.name : fromStart(command, choices, typed)
}

/** One row, or two for a verb that works with and without something after it. */
function rowsOf(command: Command): Hint[] {
  const { verb, takes, about, alone } = command
  const bare = (says: string): Hint => ({ command, text: verb, about: says, fills: verb, value: '' })
  if (takes === undefined) return [bare(about)]
  const more: Hint = { command, text: `${verb} ${takes}`, about, fills: `${verb} `, value: null }
  return alone === undefined ? [more] : [bare(alone), more]
}

/** What there is to pick from. Once the number of a setting is being typed, only the help for that. */
function picksFor(command: Command, choices: readonly Choice[], typed: string): Hint[] {
  const row = ({ name, about, takes }: Choice): Hint => {
    const text = `${command.verb} ${name}`
    return takes === undefined ? { command, text, about, fills: text, value: name } : { command, text: `${text} ${takes}`, about, fills: `${text} `, value: null }
  }
  const { verb: first, value: rest } = split(typed)
  const begun = choices.find(({ name, takes }) => takes !== undefined && rest !== null && plain(name) === first)
  return begun ? [{ ...row(begun), fills: null }] : bestFirst(choices, ({ name }) => name, typed).map(row)
}

/** What fits a line that is still being typed. */
function hintsFor(commands: readonly Command[], text: string): Hint[] {
  const { verb, value } = split(text)
  if (value === null) return bestFirst(commands.filter((one) => one.verb.startsWith(verb)), (one) => one.verb, verb).flatMap(rowsOf)
  const command = commands.find((one) => one.verb === verb)
  if (!command) return []
  if (command.takes === undefined) return plain(value) === '' ? rowsOf(command) : []
  if (command.choices) return picksFor(command, command.choices(), value)
  return rowsOf(command).slice(-1).map((row) => ({ ...row, fills: null }))
}

/** A command that takes a name whole has a row for Enter only when that name is typed. An arrow or a press still picks one. */
const rowOfName = ({ value }: Hint, typed: string) => (value !== null && isName(value, typed.trim()) ? 0 : -1)

/** The row of what is in use now. */
function rowInUse(hints: readonly Hint[]): number {
  const now = hints[0]?.command.now?.()
  return hints.findIndex((hint) => hint.value === now)
}

/** The row that Enter takes: the one in use as long as nothing comes after the verb, else the best fit. An empty line has none. */
function bestOf(hints: readonly Hint[], text: string): number {
  const [{ verb, value }, first] = [split(text), hints[0]]
  if (verb === '' || !first || first.fills === null) return -1
  if (value !== null && first.command.whole === true) return rowOfName(first, value)
  return value === null || plain(value) !== '' ? 0 : rowInUse(hints)
}

/** What Tab writes: the row that is lit. Where Enter wants the whole name, a part of one lights none, and Tab makes the name of it. */
function fillOf(hints: readonly Hint[], lit: number, text: string): string | null {
  const [first] = hints
  const isPart = first?.command.whole === true && plain(split(text).value ?? '') !== ''
  return (hints[lit] ?? (isPart ? first : undefined))?.fills ?? null
}

/** About two lines on a wide screen. */
const ROOM = 200

/** Names in a row, for as many as there is room. */
export function listed(names: readonly string[]): string {
  const fits = names.filter((_, i) => i === 0 || names.slice(0, i + 1).join(', ').length <= ROOM)
  const left = names.length - fits.length
  return left > 0 ? `${fits.join(', ')} and ${left} more` : fits.join(', ')
}

function wayOf({ isPassing }: Command, value: string, goesOn: boolean) {
  if (goesOn) return 'more'
  return isPassing?.(value) === true ? 'passing' : 'new'
}

/** Does it, or says what works instead. */
function answerOf({ needs, takes, run }: Command, value: string): ReturnType<Command['run']> {
  const first = needs?.()
  if (first !== undefined) return first
  return takes === undefined && value !== '' ? 'nothing comes after it' : run(value)
}

/** Runs before every step that can be undone. What it answers with forgets that step again. */
type Begin = () => () => void

type Answer = ReturnType<Command['run']>

/** Runs commands, whoever asks for them, and writes each one down the way it can be typed. */
function createRunner(commands: readonly Command[], begin: Begin) {
  /** What was done last. Or what works, after a command that was refused. */
  const said = shallowRef({ text: '', isWrong: false })
  /** Counts the steps and refusals. An answer that comes late is no longer wanted after one, but it is after a press on play. */
  let turn = 0
  const record = createRecord()
  function refuse(what: string, works: string) {
    turn += 1
    said.value = { text: `${what}: ${works}`, isWrong: true }
  }
  function step({ ahead }: Command, value: string) {
    ahead?.(value)
    turn += 1
    return begin()
  }
  function tell(verb: string, command: string, answer: Answer) {
    if (typeof answer === 'string') {
      refuse(verb, answer)
      return
    }
    const done = answer?.done
    said.value = { text: typeof done === 'string' ? done : (answer?.meanwhile ?? command), isWrong: false }
    const mine = turn
    if (typeof done === 'object') void done.then((text) => text !== null && (mine === turn || answer?.isNews === true) && (said.value = { text, isWrong: false }))
  }
  const find = (verb: string) => commands.find((one) => one.verb === verb)

  function exec(command: Command, value: string, goesOn = false) {
    const { verb } = command
    const isStep = !goesOn && command.isStep?.(value) === true
    const forget = isStep ? step(command, value) : () => undefined
    const answer = answerOf(command, value)
    if (typeof answer === 'string') forget()
    const text = `${verb} ${value}`.trim()
    record.add(text, answer, wayOf(command, value, goesOn))
    tell(verb, text, answer)
  }

  /** While a knob is being dragged, everything after its first move `goesOn`: all of it is one step. */
  function act(verb: string, typed = '', goesOn = false) {
    const command = find(verb)
    if (command) {
      exec(command, meaning(command, typed), goesOn)
      return
    }
    const works = listed(commands.map((one) => one.verb))
    record.add(`${verb} ${typed}`.trim(), works)
    refuse('commands', works)
  }

  /** For a button that holds the very thing it means: the value is taken as it is, and `run` may know more than the words say. */
  function give(verb: string, value: string, run?: Command['run']) {
    const command = find(verb)
    if (command) exec(run ? { ...command, run } : command, value)
  }

  /** What a control on the page needs: what there is, what is in use, and picking another. */
  function control(verb: string) {
    const command = find(verb)
    const items = computed(() => command?.choices?.().map(({ name }) => name) ?? [])
    const pick = { 'onUpdate:modelValue': (name = OFF) => act(verb, name) }
    return computed(() => ({ ...pick, items: items.value, modelValue: command?.now?.() }))
  }
  return { said, record: record.entries, act, give, control }
}

const ARROWS = new Map([['ArrowDown', 1], ['ArrowUp', -1]])
type Pressed = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'repeat' | 'isComposing' | 'keyCode'>
/** While someone types Japanese every key is for that, also the Enter at the end of a word. Safari only says so by a number. */
const isInWord = ({ isComposing, keyCode }: Pressed) => isComposing || keyCode === 229
/** An Enter that is held down takes one step. What it filled in is there to be read before the next one. */
const isHeld = ({ key, repeat }: Pressed) => key === 'Enter' && repeat
/** A Backspace that is held down empties the line and stops there. */
const closes = ({ key, repeat }: Pressed, text: string | null) => key === 'Escape' || (key === 'Backspace' && text === '' && !repeat)

/** The last line of the screen: what was done, what is typed and what fits. */
export function createLine(commands: readonly Command[], begin: Begin = () => () => undefined) {
  const { said, record, act, give, control } = createRunner(commands, begin)
  /** What stands in the line while it is open. */
  const typed = ref<string | null>(null)
  /** The part of it that is picked out, so that typing takes its place. */
  const picked = shallowRef<readonly [from: number, to: number] | null>(null)
  /** The row you moved to. Until then it is the best one. */
  const moved = ref<number | null>(null)
  const hints = computed(() => (typed.value === null ? [] : hintsFor(commands, typed.value)))
  const lit = computed(() => Math.min(moved.value ?? bestOf(hints.value, typed.value ?? ''), hints.value.length - 1))
  let takeOff: (() => void) | undefined

  /** Whatever is lit is on the screen already. */
  function show(text: string | null, row: number | null = null, pick: readonly [number, number] | null = null) {
    typed.value = text
    picked.value = pick
    moved.value = row
    takeOff?.()
    const hint = hints.value[lit.value]
    takeOff = typeof hint?.value === 'string' ? hint.command.try?.(hint.value) : undefined
  }
  const open = (text = '', pick: readonly [number, number] | null = null) => show(text, null, pick)
  const close = () => show(null)

  function light(at: number) {
    const row = Math.max(0, Math.min(at, hints.value.length - 1))
    if (row !== lit.value && typeof hints.value[row]?.fills === 'string') show(typed.value, row)
  }

  function take({ command, fills, value }: Hint) {
    if (value !== null) {
      close()
      act(command.verb, value)
    } else if (fills !== null) open(fills)
  }

  function enter() {
    const [hint, { verb, value }] = [hints.value[lit.value], split(typed.value ?? '')]
    if (hint) {
      take(hint)
      return
    }
    close()
    if (verb !== '') act(verb, value ?? '')
  }

  /** Whether there was something to fill in. If not, Tab goes on to the next control. */
  function fill(): boolean {
    const fills = fillOf(hints.value, lit.value, typed.value ?? '') ?? typed.value
    if (fills === typed.value) return false
    show(fills)
    return true
  }

  /** Whether the line was open when the key went down that is down now. A line that is drawn from text only comes after that key. */
  let wasOpen: boolean | undefined
  /** A key anywhere on the page. It answers whether it has opened or closed the line and is still held down: then the rest of it is for nobody. */
  function hold({ repeat }: Pick<Pressed, 'repeat'>): boolean {
    const isOpen = typed.value !== null
    wasOpen = repeat ? (wasOpen ?? isOpen) : isOpen
    return wasOpen !== isOpen
  }

  /** A key in the line. It answers whether that was for the line. */
  function press(e: Pressed): boolean {
    const by = ARROWS.get(e.key)
    if (isInWord(e) || isHeld(e)) return false
    if (by !== undefined) light(lit.value + by)
    else if (e.key === 'Enter') enter()
    else if (closes(e, typed.value)) close()
    else return e.key === 'Tab' && !e.shiftKey && fill()
    return true
  }

  return { typed, picked, said, record, hints, lit, open, close, light, take, hold, press, act, give, control, keys: keysOf(commands, { act, open }) }
}

/** The keys that work right now, and what each one does. */
function keysOf(commands: readonly Command[], { act, open }: { act: (verb: string, value?: string) => void; open: (text?: string) => void }) {
  return computed(() => [
    ...commands.flatMap(({ verb, takes, alone, keys = [] }) =>
      keys
        .filter(({ isOn }) => isOn?.() ?? true)
        .map(({ key, name, text, value }) => ({ key, name, text, press: () => (takes !== undefined && alone === undefined && !value ? open(`${verb} `) : act(verb, value?.())) })),
    ),
    { key: '/', name: '/', text: 'command', press: () => open() },
  ])
}

export type Line = ReturnType<typeof createLine>
