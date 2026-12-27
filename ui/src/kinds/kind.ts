/** What a kind of block says about itself. `S` is how its knobs are set: a compressor's threshold and ratio, an EQ's bands. */
import type { Screen } from '../parts/screen'
import type { Color } from '../parts/themes'
import type { Band, Odd, Report, Status } from '../types'

export type Scale = { lo: number; hi: number; log?: boolean }

/** How a number is typed. `from` is for one that isn't typed the way meek counts it. */
export type Typed = { name: string; unit: string; show: (v: number) => string; from?: (n: number) => number }

/** `band` is for an EQ, where every band has the same knobs. */
export type Knob<S> = {
  name: string
  scale: Scale
  /** Where the scale gets longer when meek's own value is past its end. */
  grows?: 'down' | 'both'
  show: (v: number) => string
  /** The numbers of an EQ are typed together, as a band, so its knobs have none of this. */
  typed?: Typed
  get: (set: S, band: number) => number
  set: (set: S, v: number, band: number) => S
}

/** One thing to set in a block, the way it is typed. */
export type Setting<S> = {
  name: string
  takes: string
  /** What works. */
  range: string
  show: (set: S) => string
  /** The knobs with this in them, or nothing when it can't be read or doesn't go that far. */
  read: (text: string, set: S) => S | null
  /** For a change that leaves no setting behind, such as one band more: what the line says after its name. */
  said?: (next: S, text: string) => string
}

/**
 * How one block compares with the original: one word for it. `near` is off by little. `ask` is what to do in the
 * project when nothing here can help. `says` is what to know about it that asks for nothing. `song` is there when only one
 * part is off, and says how the whole song compares.
 */
export type Verdict = { status: Status; word: string; near?: boolean; ask?: string; says?: string; song?: Verdict }

export type Daw = 'reaper' | 'plugins' | 'live'
/** One control as the other program names it. `at` places its knob or slider; without it, it's a choice. */
export type Control = { name: string; value: string; at?: number; rough?: boolean }
export type Panel = { plugin: string; maker: string; controls: Control[] }

export type Kind<S, Id extends string = string> = {
  /**
   * The word you type for it, the Japanese one for the same thing, and its name in full. A chain in core calls a kind by
   * that first word too. The list in `all.ts` goes by core's units instead, where a `verb` is a `room`.
   */
  name: string
  jp: string
  title: string
  /** What it is for, in a few words. */
  about: string
  /** Something to type for it. */
  such: string
  /** Whether it runs beside the voice, on a track of its own. */
  isSend: boolean
  /** Where its knobs are when meek has no use for it. */
  rest: S
  /** The same knobs turned down until they change nothing: only the amounts are left to find. */
  untouched: (set: S) => S
  /** Whether it changes anything that can be heard. */
  isDoing: (set: S) => boolean
  /** No two kinds can have a knob of the same name, so a delay's `level` is called `echo` here. */
  knobs: Record<Id, Knob<S>>
  /** What can be typed for it besides its knobs. `goal` is where meek would put it. */
  more?: (set: S, goal: S) => Setting<S>[]
  /** The one setting people ask about first. */
  main: (set: S) => string
  /** Its small picture. `cut` is how far the compressor turns the voice down, in dB, over the song. */
  stamp: (screen: Screen, now: { set: S; cut: ArrayLike<number> }, color: Color) => void
  judge: (r: Report) => Verdict
  /** Its word for too little of what it adds, which more of it can put right. */
  lacks?: string
  /** The readings that it goes by in one part of the song, the one that counts first. */
  hears: readonly string[]
  /** How one part differs, and what would change that. */
  differs?: (part: string, odd: Odd) => [how: string, change: string]
  /** Whether the whole song is clearly off in something else than these parts. */
  besides?: (r: Report, odd: readonly Odd[]) => boolean
  /** What to do in the project about too much of it, which nothing added here can take away. */
  redo: string
  /** What to know in your DAW beside its settings, once they match. `eq` is the EQ that meek asks for. */
  tips?: (r: Report, eq: readonly Band[]) => string[]
  /** Its plug-in in each DAW, with every control. */
  panels: Record<Daw, (set: S, band: number) => Panel>
}
