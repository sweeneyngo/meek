import type * as React from 'react'

type Go = () => void
/** Starts a drag. */
type Grab = (e: React.PointerEvent) => void
/** A name from Meek.THEMES, a list of four or five colors (screen, text, you, original, frames), or what Meek.theme() returns. */
type Theme = string | string[] | object
/** A name from Meek.PAIRS, or two names from Meek.FACES: [titles, text]. */
type Faces = string | [string, string]
/** Draws on a small screen of dots: s.w, s.h, s.dot, s.tone, s.box, s.line, s.row, s.dots. */
type Paint = (s: any) => void
/** A word to pick, or one with its own state and action. */
type Word = string | { label: string; on?: boolean; onPick?: Go }
/** The place between two blocks. */
interface SlotProps {
  id?: string
  hot?: boolean
  onOpen?: (e: React.MouseEvent) => void
}

export interface LookProps {
  theme?: Theme
  faces?: Faces
  dither?: 'bayer' | 'dots' | 'lines' | 'noise'
  /** Size of a dot in pixels. */ dots?: 2 | 3 | 4 | 5
  /** Thin dark lines over everything. */ scan?: boolean
  className?: string
  style?: React.CSSProperties
  children?: React.ReactNode
}
export interface WorkbenchProps {
  layout?: 'bench' | 'focus' | 'review' | 'console' | 'library' | 'look'
  route?: 'simple' | 'serial' | 'parallel' | 'vintage'
  /** Which block is open, counted from 0. */ sel?: number
  /** Commands to run first. */ run?: string[]
  look?: { scheme?: string; pair?: string; dither?: string; cell?: number; scan?: boolean }
  height?: number | string
}
export interface PhoneProps {
  /** How you get from one pane to the next. */ way?: 'path' | 'words' | 'page'
  /** The pane it opens with. */
  place?: 'vocal' | 'chain' | 'block' | 'readings' | 'daw' | 'song' | 'songs' | 'add' | 'new' | 'look'
  /** Whether your vocal is in yet. */ vocal?: 'none' | 'busy' | 'wrong' | 'there'
  route?: WorkbenchProps['route']
  sel?: number
  /** The chosen band of an EQ, from 0. */ band?: number
  run?: string[]
  look?: WorkbenchProps['look']
  /** The list under the title is open. */ open?: boolean
  /** Stands in the last line, to be typed on. */ type?: string
  /** Width and height of a small one. Without it, the whole window. */ size?: [number, number]
  /** What the phone keeps for itself: top, sides, bottom. */ safe?: [number, number, number]
}
export interface PictureProps {
  paint: Paint
  /** What it shows, in a sentence. */ label?: string
  /** Finer dots, for a picture the size of a stamp. */ small?: boolean
  className?: string
  style?: React.CSSProperties
}
export interface ThemeTileProps {
  name: string
  mood?: string
  colors?: object
  chosen?: boolean
  onPick?: Go
  onOver?: Go
  onOut?: Go
}
export interface TypeTileProps {
  name: string
  mood?: string
  faces?: [string, string]
  chosen?: boolean
  onPick?: Go
  onOver?: Go
  onOut?: Go
}
export interface ColorRowProps {
  label: string
  color: string
  /** What is typed so far, if it is not a color yet. */ text?: string
  /** Contrast, as "5.8:1". */ note?: string
  /** Too weak to read: shows a fix button. */ dim?: boolean
  /** Too close to your own color. */ alike?: boolean
  chosen?: boolean
  onPick?: Go
  onType?: (e: React.ChangeEvent<HTMLInputElement>) => void
  onDone?: Go
  onFix?: Go
}
export interface LampsProps {
  /** Hue 0 to 360, the others 0 to 1. */ color: { h: number; s: number; l: number }
  /** What the color is for. */ name?: string
  onPick?: (color: { h: number; s: number; l: number }) => void
}

export interface PaneProps {
  title: string
  /** The kind it shows now. */ kind?: string
  /** Every kind it can turn into. */ kinds?: { v: string; label: string }[]
  onKind?: (kind: string) => void
  onRight?: Go
  onDown?: Go
  onClose?: Go
  /** No frame and no title bar. */ bare?: boolean
  height?: number | string
  flex?: number | string
  children?: React.ReactNode
}
export interface LayoutProps {
  rows: {
    flex: string | number
    cols: { flex: string | number; pull?: Grab; panes: { id: string; flex: string | number; pull?: Grab }[] }[]
  }[]
  pad?: number | string
  children: (pane: any) => React.ReactNode
}
export interface LayoutMapProps {
  name: 'bench' | 'focus' | 'review' | 'console' | 'library' | 'look'
  height?: number
}
export interface MenuProps {
  label: string
  items: { label: string; on?: boolean; accent?: boolean; about?: string; jp?: string; onPick?: Go }[]
  columns?: number
  /** Height of a row, 25 to 28. */ row?: number
  /** Width of the first column, such as "8ch". */ first?: string
  role?: 'group' | 'menu' | 'listbox'
  style?: React.CSSProperties
}
export interface CommandLineProps {
  /** The last thing that happened, as a command. */ last?: string
  wrong?: boolean
  open?: boolean
  value?: string
  hints?: MenuProps['items']
  keys?: KeyHintProps[]
  onOpen?: Go
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
  onKey?: (e: React.KeyboardEvent) => void
}
export interface KeyHintProps {
  k: string
  label: string
  onClick?: Go
}
export interface FlashProps {
  jp: string
  text: string
}

export interface ButtonProps {
  kind?: 'main' | 'chosen' | 'plain' | 'bare'
  /** Read aloud instead of the word. */ label?: string
  /** Smallest width in pixels. */ wide?: number
  pressed?: boolean
  onClick?: Go
  children?: React.ReactNode
}
export interface WordsProps {
  items: Word[]
  value?: string | string[]
  onPick?: (word: string) => void
  label?: string
  /** Read aloud, not shown. */ name?: string
  pad?: number
}
export interface StepperProps {
  label: string
  value: string
  less?: string
  more?: string
  onStep?: (by: -1 | 1) => void
  onType?: Go
}
export interface SelectProps {
  label: string
  options: (string | { v: string; label: string })[]
  value: string
  onPick?: (value: string) => void
}
export interface MeterProps {
  /** 0 to 1. */ value: number
  bar?: boolean
}

export interface BlockProps {
  name: string
  jp?: string
  /** The main setting, short. */ value: string
  /** How it compares with the original, or `match`, `close`, `by ear` or `off`. */ word?: string
  paint?: Paint
  on?: boolean
  chosen?: boolean
  locked?: boolean
  dragging?: boolean
  label?: string
  slot?: SlotProps
  onPick?: Go
  onPower?: Go
  onGrab?: Grab
}
export interface SplitProps extends BlockProps {
  lanes: { level: string; blocks: BlockProps[]; end?: SlotProps; onLevel?: Grab }[]
}
export interface ChainProps {
  blocks: (BlockProps | SplitProps)[]
  end?: SlotProps
  sends?: BlockProps[]
  sendEnd?: SlotProps
  fader?: BlockProps
}
export interface PipeProps {
  words: { mark: string; name: string; note?: string; chosen?: boolean; on?: boolean; onPick?: Go; slot?: SlotProps }[]
}
export interface BlockTileProps {
  name: string
  title: string
  jp?: string
  about: string
  count?: string
  paint?: Paint
  onAdd?: Go
}

export interface EditorProps {
  plot: PlotProps
  info?: BlockInfoProps | false
  styles?: MenuProps['items'] | null
  knobs?: KnobProps[]
  addBand?: MenuProps['items'] | null
  bands?: BandProps[] | null
  /** The chosen band as knobs, for a phone. */ dials?: KnobProps[]
}
export interface PlotProps {
  paint: Paint
  label: string
  /** The original, you, and what the white line is. */ legend?: string[]
  axis?: { /** 0 to 1 */ at: number; label: string | number }[]
  points?: {
    n: number
    x: number
    y: number
    on?: boolean
    chosen?: boolean
    label?: string
    onGrab?: Grab
    onWheel?: (e: WheelEvent) => void
    onKey?: (e: React.KeyboardEvent) => void
  }[]
  levels?: { y: number; label: string; onGrab?: Grab }[]
  times?: { x: number; label: string; /** The knob it moves. */ knob?: string; onGrab?: Grab }[]
  /** Stands in place of the legend while a finger covers the numbers. */ tip?: string | false
  /** A double-click on an empty spot. */ onAdd?: (e: React.MouseEvent) => void
}
export interface BlockInfoProps {
  name: string
  jp?: string
  title: string
  about?: string
  actions?: MenuProps['items']
}
export interface KnobProps {
  label: string
  /** 0 to 1. */ value: number
  /** The value as people read it. */ text: string
  /** Where meek would set it, 0 to 1. */ target?: number | null
  targetText?: string
  /** A third line, such as "= 29 ms". */ note?: string
  /** The block it belongs to, read aloud before the label. */ name?: string
  onTurn?: (value: number) => void
  onTake?: Go
  onType?: Go
  onNote?: Go
  /** Makes it one for thumbs, where all of it turns. Runs when it is touched. */ onHold?: Go
  /** A thumb has hold of it, or had it last. */ held?: boolean
}
export interface BandProps {
  n: number
  type: 'bell' | 'lowshelf' | 'highshelf' | 'lowcut' | 'highcut' | 'notch'
  freq: string
  gain: string
  q: string
  dynamic?: boolean
  on?: boolean
  chosen?: boolean
  onPick?: Go
  onType?: (type: string) => void
  onDrop?: Go
  onPower?: Go
  onDynamic?: Go
  grabFreq?: Grab
  grabGain?: Grab
  grabQ?: Grab
}

export interface ReadingsProps {
  /** Top left, such as "8 off". */ off: string
  rows: {
    label: string
    unit: string
    yours: string
    theirs: string
    /** -1 to 1. */ lean: number
    ok?: boolean
    none?: boolean
    quiet?: boolean
    /** Names the block that would reach it, such as "+ double". */ fix?: string | null
    onFix?: Go
  }[]
}
export interface SuggestionProps {
  name: string
  jp?: string
  tag?: string
  gain: string
  lines: { k: string; was?: string; now?: string }[]
  chosen?: boolean
  onPick?: Go
  onTake?: Go
  onKeep?: Go
}
export interface RowsProps {
  rows: { name: string; about?: string; value?: string; title?: string; onPick?: Go }[]
  first?: string
  tight?: boolean
}
export interface ListingProps {
  lines: { mark?: string; name?: string; text?: string }[]
  /** Width of the names, to line them up. */ first?: string
  tone?: 'you' | 'original'
}
export interface PairsProps {
  rows: { label: string; value: string }[]
}
export interface HeatProps {
  cols: string[]
  rows: { name: string; /** 0 to 4 each. */ cells: number[] }[]
}

export interface SongProps {
  paint: Paint
  /** 0 to 1 over the song. */ parts: { name: string; from: number; to: number; chosen?: boolean; onPick?: Go }[]
  head: number
  lifts?: { name: string; label: string; from: number; to: number; y: number; onGrab?: Grab }[]
  onSeek?: Grab
}
export interface LogProps {
  lines: { text: string; kind?: 'command' | 'result' | 'wrong' }[]
  value?: string
  placeholder?: string
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
  onKey?: (e: React.KeyboardEvent) => void
  onSend?: (e: React.FormEvent) => void
}

export interface TopProps {
  title: string
  /** How the open block compares, such as "uneven". */ word?: string
  locked?: boolean
  /** What can be done with it, behind the title. */ list?: MenuProps['items']
  /** Whether the list shows. */ open?: boolean
  onOpen?: (open: boolean) => void
  /** The switch of the open block. */ power?: React.ReactNode
  /** For what lies over the rest: a cross instead of the list. */ onClose?: Go
  /** The score and `match`. */ children?: React.ReactNode
}
export interface StepProps {
  name: string
  /** The main setting, short. */ value: string
  /** How it compares with the original, or `match`, `close`, `by ear` or `off`. */ word?: string
  paint?: Paint
  on?: boolean
  chosen?: boolean
  locked?: boolean
  label: string
  onPick?: Go
  onPower?: Go
}
export interface StepsProps {
  steps: (StepProps & { id: string; inLane?: boolean })[]
  /** Goes under the chosen one. */ open?: React.ReactNode
  onAdd?: Go
}
export interface OpenBlockProps extends EditorProps {
  /** As long as it gets, for a page that scrolls. */ flows?: boolean
}
export interface InHandProps {
  label: string
  text: string
  /** Empty when there is nothing to take, so the place stays. */ targetText?: string
  note?: string
  onStep?: (by: -1 | 1) => void
  onType?: Go
  onTake?: Go
  onNote?: Go
  /** Runs before each of the others. */ onHold?: Go
}
export interface PathProps {
  label: string
  words: {
    /** What stands before it, as in `Pipe`. */ mark?: string
    name: string
    here?: boolean
    on?: boolean
    /** Can't be gone to yet. */ waits?: boolean
    onPick?: Go
  }[]
}
export interface DeckProps {
  /** `play` or `stop`. */ play: string
  paint: Paint
  /** Where the song is, such as "27.3%". */ head: string
  clock: string
  /** The original is heard, not you. */ original?: boolean
  /** The song is open. */ open?: boolean
  waits?: boolean
  onPlay?: Go
  onOpen?: Go
  onFlip?: Go
}
