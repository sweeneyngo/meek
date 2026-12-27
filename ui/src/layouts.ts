/** Which panes stand where: the layouts to start from, what was dragged or turned in each, the one pane of a narrow screen, and the commands for that. */
import { type Ref, computed, ref } from 'vue'
import { type Command, listed } from './line'
import { kept } from './parts/kept'

/** Every pane there is, and what it shows. The first of them that is on the screen makes way for one that isn't. */
const PANES = {
  'close up': 'both voices, close up',
  'in your DAW': 'every plug-in, as a mixer',
  'against the original': 'each reading, yours beside the original’s',
  pipe: 'the chain as a line of text',
  suggestions: 'what meek would change, best first',
  takes: 'how close each check came',
  console: 'every command and what came of it',
  color: 'themes, each in its own colors',
  type: 'typefaces, and what the pictures are woven from',
  chain: 'every block, in the order the sound takes',
  song: 'the whole song',
  block: 'the open block, with every knob it has',
}
export type PaneName = keyof typeof PANES
const isPane = (name: string): name is PaneName => Object.hasOwn(PANES, name)
const NAMES = Object.keys(PANES).filter(isPane)
/** The pane a text means, in small letters or large ones, or else the text. */
const named = (text: string) => NAMES.find((one) => one.toLowerCase() === text.toLowerCase()) ?? text
export const IN_DAW = 'in your DAW' satisfies PaneName

/** What a narrow screen shows, one at a time. The look is one pane there, and a layout on a wide one. */
const LITTLE = {
  chain: PANES.chain,
  'against the original': PANES['against the original'],
  [IN_DAW]: PANES[IN_DAW],
  block: PANES.block,
  song: PANES.song,
  look: 'colors, typefaces and dots',
}
export type LittlePane = keyof typeof LITTLE
/** These need a vocal that is mixed. */
export const isMixed = (name: string) => ['block', 'against the original', IN_DAW].includes(name)
/** Where a narrow screen calls a pane by a shorter name, that can be typed too. */
const SHORT: Partial<Record<string, LittlePane>> = { readings: 'against the original' }
export const isLittle = (name: string): name is LittlePane => Object.hasOwn(LITTLE, name)

/** A pane with its share of its column, and a column with its share of its row. Without a share, it goes by what the pane shows. */
type Place = { name: PaneName; share: number | null }
type Column = { places: Place[]; share: number | null }
type Rows = Column[][]

/** Rows with `;` between them, columns with `|` and panes with `,`. A number is a share: of a column before its panes, of a pane after its name. */
const LAYOUTS = {
  bench: 'chain; block | against the original, close up; song',
  focus: 'block; pipe',
  review: '1.2: suggestions | 1.75: block | 1: against the original, takes; song',
  console: '1: console | 1.1: block 2, against the original 1; song',
  look: 'chain; 1: color 5, type 7 | 1.3: block',
}
type LayoutName = keyof typeof LAYOUTS
const isLayout = (name: string): name is LayoutName => Object.hasOwn(LAYOUTS, name)
const LAYOUT_NAMES = Object.keys(LAYOUTS).filter(isLayout)
/** The ones you work in. `look` is where you go for a moment, and it leads back to the one before. */
export const WORK_NAMES = LAYOUT_NAMES.filter((one) => one !== 'look')
const LAYOUT_ABOUTS: Record<LayoutName, string> = {
  bench: 'the chain, one open block, how far off you are, and the song',
  focus: 'one block and nothing else',
  review: 'what meek suggests, one block at a time',
  console: 'every command and what came of it',
  look: 'colors, typefaces and dots, on the screen you work with',
}

/** What a pane asks for where nobody has dragged. The mixer only has its strips with most of the width, and the readings need the height for all twelve. */
const WIDE: Partial<Record<PaneName, number>> = { block: 2.4, [IN_DAW]: 3.4 }
const HIGH: Partial<Record<PaneName, number>> = { block: 2.6, [IN_DAW]: 7, 'against the original': 3 }
/** These need no more height than this when they have a row to themselves. */
const STRIPS: Partial<Record<PaneName, string>> = { chain: 'clamp(144px, 18vh, 168px)', pipe: '108px', song: 'clamp(86px, 11.2vh, 112px)' }

/** A row as it is drawn. Without a height of its own, it shares what is left. */
export type Row = { height: string | null; columns: { share: number; panes: { name: PaneName; share: number }[] }[] }
/** The edge after this column, or after this pane in it. */
export type Edge = { row: number; column: number; pane?: number }

const COLUMN = /^(?:(\d+(?:\.\d+)?): )?(.+)$/
const PLACE = /^(.+?)(?: (\d+(?:\.\d+)?))?$/
/** A text with a number that may be missing. */
const shareOf = (text: string | undefined) => (text === undefined ? null : Math.max(0.01, Number(text)))

function readColumn(text: string): Column | null {
  const [, share, panes = ''] = COLUMN.exec(text.trim()) ?? []
  const places = panes.split(', ').flatMap((one): Place[] => {
    const [, name = '', own] = PLACE.exec(one) ?? []
    return isPane(name) ? [{ name, share: shareOf(own) }] : []
  })
  return places.length === panes.split(', ').length ? { places, share: shareOf(share) } : null
}
/** Nothing for a text that isn't one, or that has a pane twice. */
function readRows(text: string): Rows | null {
  const rows = text.split(';').map((row) => row.split('|').flatMap((column) => readColumn(column) ?? []))
  const names = namesIn(rows)
  const isWhole = names.length === text.split(/[;|,]/).length && new Set(names).size === names.length
  return isWhole ? rows : null
}
const written = (share: number | null, how: (digits: string) => string) => (share === null ? '' : how(String(Number(share.toFixed(3)))))
const writeRows = (rows: Rows) =>
  rows.map((row) => row.map(({ share, places }) => written(share, (n) => `${n}: `) + places.map((one) => one.name + written(one.share, (n) => ` ${n}`)).join(', ')).join(' | ')).join('; ')
const namesIn = (rows: Rows) => rows.flatMap((row) => row.flatMap(({ places }) => places.map(({ name }) => name)))

const widthOf = ({ share, places }: Column) => share ?? Math.max(...places.map(({ name }) => WIDE[name] ?? 1))
const heightOf = ({ share, name }: Place) => share ?? HIGH[name] ?? 1

function drawn(rows: Rows): Row[] {
  const strips = rows.map((row) => {
    const [only, ...others] = namesIn([row])
    return only !== undefined && others.length === 0 ? (STRIPS[only] ?? null) : null
  })
  // Something has to take the room that is left.
  const isFull = strips.includes(null)
  return rows.map((row, i) => ({
    height: isFull ? (strips[i] ?? null) : null,
    columns: row.map((column) => ({ share: widthOf(column), panes: column.places.map((one) => ({ name: one.name, share: heightOf(one) })) })),
  }))
}
/** A layout from its text, or nothing when it isn't one. */
export function drawnFrom(text: string): Row[] | null {
  const rows = readRows(text)
  return rows && drawn(rows)
}
/** Panes that stand one under another. */
export const stacked = (names: readonly PaneName[]) => drawn(names.map((name) => [{ share: null, places: [{ name, share: null }] }]))

/** Two neighbors share what they have together anew, with this much of it for the one at `i`. */
function shared<T extends { share: number | null }>(all: readonly T[], i: number, at: number, sizeOf: (one: T) => number): T[] {
  const both = all.slice(i, i + 2).reduce((sum, one) => sum + sizeOf(one), 0)
  return all.map((one, j) => (j === i || j === i + 1 ? { ...one, share: both * (j === i ? at : 1 - at) } : one))
}
const keptRows = (one: LayoutName) => kept(`meek layout ${one}`, LAYOUTS[one], (text) => readRows(text) !== null)

/** `isNarrow` is for a window with room for one pane at a time. */
export function createLayouts(isNarrow: Readonly<Ref<boolean>>) {
  const picked = kept('meek layout', 'bench', (one) => WORK_NAMES.some((work) => work === one))
  const isLook = ref(false)
  const name = computed(() => (isLook.value ? 'look' : (WORK_NAMES.find((one) => one === picked.value) ?? 'bench')))
  const texts = { bench: keptRows('bench'), focus: keptRows('focus'), review: keptRows('review'), console: keptRows('console'), look: keptRows('look') }
  const rows = computed(() => readRows(texts[name.value].value) ?? [])
  const write = (next: Rows) => void (texts[name.value].value = writeRows(next))

  /** The pane that was asked for last. */
  const open = ref<PaneName | LittlePane>('close up')
  /** Counts the times one was asked for, so that what lies over it can make way. */
  const asks = ref(0)
  /** The one pane of a narrow screen. */
  const little = computed<LittlePane>(() => (isLittle(open.value) ? open.value : 'chain'))
  /** The panes on the screen, in order. */
  const panes = computed<(PaneName | LittlePane)[]>(() => (isNarrow.value ? [little.value] : namesIn(rows.value)))

  /** On a narrow screen this is how you get to a pane. On a wide one there may be no place for it. */
  function goTo(what: LittlePane) {
    if (!isNarrow.value) return
    open.value = what
    asks.value += 1
  }

  /** Answers whether it was open already. Then it goes back to how it comes. */
  function pick(to: LayoutName): boolean {
    const isAgain = to === name.value
    if (isAgain) texts[to].value = LAYOUTS[to]
    isLook.value = to === 'look'
    if (to !== 'look') picked.value = to
    return isAgain
  }
  /** Opens the look, or goes back to the layout before it. Answers whether it is open now. */
  const turnLook = () => (isLook.value = !isLook.value)

  /** What isn't on the screen takes the place of another pane, and two that both are change places. The look keeps its themes: only where you say whose place it is does something else come there. */
  function show(what: PaneName, instead?: PaneName) {
    open.value = what
    if (instead === undefined && !panes.value.includes(what)) isLook.value = false
    const there = panes.value
    if (there.includes(what) && instead === undefined) return
    const out = instead ?? NAMES.find((one) => there.includes(one))
    const swap = (one: PaneName): PaneName => {
      if (one === out) return what
      return one === what && out !== undefined ? out : one
    }
    write(rows.value.map((row) => row.map((column) => ({ ...column, places: column.places.map((one) => ({ ...one, name: swap(one.name) })) }))))
  }

  /** Moves an edge: `at` is how much of the two beside it the first one gets, from 0 to 1. */
  function pull({ row, column, pane }: Edge, at: number) {
    const inside = (one: Column, i: number): Column => (i === column && pane !== undefined ? { ...one, places: shared(one.places, pane, at, heightOf) } : one)
    const pulled = (columns: Column[]) => (pane === undefined ? shared(columns, column, at, widthOf) : columns.map(inside))
    write(rows.value.map((columns, i) => (i === row ? pulled(columns) : columns)))
  }

  return { name, rows: computed(() => drawn(rows.value)), panes, little, open, asks, isNarrow, isLook, turnLook, pick, show, goTo, pull }
}
export type Layouts = ReturnType<typeof createLayouts>

/** What someone has chosen about the look and the layouts since they have been there. */
const CHOSEN = ['meek layout', ...LAYOUT_NAMES.map((one) => `meek layout ${one}`), 'meek guides theme', 'meek faces', 'meek dither', 'meek dots']
/** What to say, once, to somebody who chose any of that while it still stood in the bars. */
export function whereItWent(): string | null {
  const told = kept('meek look is behind its word', 'no')
  if (told.value !== 'no') return null
  told.value = 'yes'
  return CHOSEN.some((key) => kept(key, '').value !== '') ? 'look  colors, typefaces, dots and layouts are in here now' : null
}

/** For colors no song is needed, so this always works. */
export const lookCommand = ({ isNarrow, turnLook, goTo }: Layouts): Command => ({
  verb: 'look',
  about: 'colors, typefaces, dots and the layouts, or back from there',
  run() {
    if (isNarrow.value) goTo('look')
    else if (!turnLook()) return { done: 'look  off' }
  },
  keys: [{ key: '6', name: '6', text: 'look' }],
})

/** `needsBlocks` says what to do first while there are no blocks to lay out, and `needsSong` while there is no song. */
export function layoutCommands({ name, panes, open, isNarrow, pick, show, goTo }: Layouts, needsBlocks: () => string | undefined, needsSong: () => string | undefined): Command[] {
  /** One pane alone may need less. */
  const needs = () => (isNarrow.value ? undefined : needsBlocks())
  function needsFor(what: string) {
    if (isMixed(what)) return needsBlocks()
    return what === 'song' ? needsSong() : undefined
  }
  const needsRoom = () => (isNarrow.value ? 'a window of 1080 pixels or wider. Here, type show and a pane' : undefined)
  /** Without blocks there is nothing to lay out, but colors to pick all the same. */
  const laidOut = () => (needsBlocks() === undefined ? LAYOUT_NAMES : LAYOUT_NAMES.filter((one) => one === 'look'))
  const abouts = () =>
    Object.entries(isNarrow.value ? LITTLE : PANES)
      .filter(([one]) => !isNarrow.value || needsFor(one) === undefined)
      .map(([one, about]) => ({ name: one, about }))
  const shown = () => abouts().map((one) => one.name)
  /** On a narrow screen there is no other pane to take the place of. */
  function alone(typed: string, instead: string | undefined) {
    const what = SHORT[typed.toLowerCase()] ?? typed
    if (!isLittle(what) || instead !== undefined) return listed(shown())
    const first = needsFor(what)
    if (first === undefined) goTo(what)
    return first
  }
  return [
    {
      verb: 'layout',
      takes: '<name>',
      about: 'the same panes, arranged for one kind of work',
      needs: needsRoom,
      choices: () => (needsRoom() === undefined ? laidOut().map((one) => ({ name: one, about: LAYOUT_ABOUTS[one] })) : []),
      now: () => name.value,
      run(to) {
        const first = to === 'look' ? undefined : needsBlocks()
        if (first !== undefined) return first
        if (!isLayout(to)) return listed(LAYOUT_NAMES)
        return pick(to) ? { done: `layout ${to}  as it comes` } : undefined
      },
      keys: WORK_NAMES.map((one, i) => ({ key: String(i + 1), name: String(i + 1), text: one, value: () => one, isOn: () => name.value !== one })),
    },
    {
      verb: 'show',
      takes: '<pane>',
      about: 'a pane, or one in the place of another: show console for close up',
      needs,
      choices: () => (needs() === undefined ? abouts() : []),
      now: () => panes.value.find((one) => one === open.value),
      run(value) {
        const [, what = '', instead] = (/^(.+?)(?: for (.+))?$/.exec(value) ?? []).map((text: string | undefined) => text && named(text))
        if (isNarrow.value) return alone(what, instead)
        if (!isPane(what)) return listed(shown())
        if (instead === undefined) return show(what)
        const there = panes.value.filter((one) => shown().includes(one))
        if (!isPane(instead) || !there.includes(instead)) return `there is ${listed(there)}`
        return show(what, instead)
      },
    },
  ]
}
