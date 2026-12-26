import { readOnly } from './api'
import { type Desk, UNITS, deskOf, setOf, withSet } from './desk'
import { ALL, type Sets, namesIn, perKind, tableOf } from './kinds/all'
import { counted } from './kinds/eq'
import type { Kind, Setting as SettingOf, Typed } from './kinds/kind'
import { typedKnob } from './kinds/typing'
import { KNOBS, KNOBS_OF, type KnobId } from './knobs'
import { listed } from './line'
import type { Rack, Setup } from './rack'
import type { Unit } from './types'
import { SET, inSong, redo } from './verdict'

export { KINDS, bandWords, has, shownBand } from './kinds/bands'
export { db, hz } from './kinds/typing'

/** What each unit is called as a block: the word you type for it, and the Japanese one for the same thing. */
export const BLOCKS: Record<Unit, { name: string; jp: string }> = perKind((unit) => ({ name: ALL[unit].name, jp: ALL[unit].jp }))

/** The unit that goes by this name. */
export const unitCalled = (name: string): Unit | undefined => namesIn(ALL).find((unit) => ALL[unit].name === name)

/** Its name in full. */
export const TITLES: Record<Unit, string> = perKind((unit) => ALL[unit].title)

/** One thing to set in a block, the way it is typed. */
export type Setting = SettingOf<Desk>

/** A knob that is typed by its name. Those of an EQ are typed as a band. */
type Named = Exclude<KnobId, 'freq' | 'gain'>
const isNamed = (id: KnobId): id is Named => KNOBS[id].typed !== undefined
export const TYPED: Record<Named, Typed> = tableOf(
  namesIn(KNOBS).flatMap((id) => {
    const { typed } = KNOBS[id]
    return typed && isNamed(id) ? [[id, typed] as const] : []
  }),
)
/** The knobs of each block that are typed by their names. */
export const KNOBS_IN: Record<Unit, Named[]> = perKind((unit) => KNOBS_OF[unit].filter(isNamed))

/** What can be typed for a block besides its knobs. */
function moreIn<U extends Unit>(unit: U, desk: Desk, goal: Desk): Setting[] {
  const { more }: Kind<Sets[U]> = ALL[unit]
  return (more?.(setOf(desk, unit), setOf(goal, unit)) ?? []).map(({ show, read, said, ...one }) => ({
    ...one,
    show: (d) => show(setOf(d, unit)),
    read(text, d) {
      const next = read(text, setOf(d, unit))
      return next && withSet(d, unit, next)
    },
    ...(said ? { said: (d: Desk, text: string) => said(setOf(d, unit), text) } : {}),
  }))
}

/** Everything there is to set in a block. `goal` is where meek would put it all. */
export function settingsOf(unit: Unit, desk: Desk, goal: Desk): Setting[] {
  const knobs = KNOBS_IN[unit].map((id) => typedKnob(KNOBS[id], TYPED[id], goal))
  return [...knobs, ...moreIn(unit, desk, goal)]
}

const mainOf = <U extends Unit>(unit: U) => (d: Desk) => ALL[unit].main(setOf(d, unit))
/** The one setting people ask about first. */
export const MAIN: Record<Unit, (d: Desk) => string> = perKind((unit) => mainOf(unit))

/** From how many bands to how many. A flat one counts for nothing on the block, so then it is how many there are. */
function countsFrom(a: Desk, b: Desk): string {
  const [was, is] = [MAIN.eq(a), MAIN.eq(b)]
  return was === is ? `${counted(a.eq.length)} → ${counted(b.eq.length)}` : `${was} → ${is}`
}

/** Whether this changes anything. What leaves no setting behind, such as one band more, always does. */
export const isNew = ({ said, show }: Setting, from: Desk, to: Desk) => said !== undefined || show(from) !== show(to)

/** Where a setting was when this step began, and where it is. */
export function wentTo({ show, said }: Setting, from: Desk, to: Desk, text: string): string {
  if (said) return said(to, text)
  const [was, is] = [show(from), show(to)]
  return was === is ? is : `${was} → ${is}`
}

/** One setting that is different from one setup to another. Without `was` it is new, and without `is` it goes. */
export type Change = { name: string; was: string; is: string }
/** What is different in one block. Bands that only one of the two has are listed too. */
export function changesIn(unit: Unit, a: Desk, b: Desk): Change[] {
  const [before, after] = [settingsOf(unit, a, b), settingsOf(unit, b, a)]
  const all = before.length > after.length ? before : after
  return all.map(({ name, show }) => ({ name, was: show(a), is: show(b) })).filter(({ was, is }) => was !== is)
}

const isOn = ({ chain }: Setup, unit: Unit) => chain.find((one) => one.unit === unit)?.on

/** What is different from one setup to another, the way it is typed: `comp ratio 4.0:1 → 3.0:1`. */
export function changesFrom(a: Setup, b: Setup, units: readonly Unit[] = UNITS): string[] {
  const isTouched = (unit: Unit) => a.live.has(unit) || b.live.has(unit)
  const [was, is] = [deskOf(a.chain), deskOf(b.chain)]
  return units.flatMap((unit) => {
    const { name } = BLOCKS[unit]
    const power = isOn(a, unit) === isOn(b, unit) ? [] : [`${name} ${isOn(b, unit) === true ? 'on' : 'off'}`]
    if (!isTouched(unit)) return power
    if (unit === 'eq' && was.eq.length !== is.eq.length) return [...power, `${name} ${countsFrom(was, is)}`]
    return [...power, ...changesIn(unit, was, is).map((one) => `${name} ${one.name} ${one.was} → ${one.is}`)]
  })
}

/** What only you can put right, in your project: your vocal already has too much of it, or only one part is off. */
export const forYou = ({ stuck, words }: Pick<Rack, 'stuck' | 'words'>, unit: Unit) => (stuck(unit) ? redo(unit, words.value[unit], !readOnly) : undefined)

/** What to know about a block that asks for nothing: how far off the tone is, and what meek leaves of that. */
export const leaves = ({ out, words }: Pick<Rack, 'out' | 'words'>, unit: Unit) => (out.value.has(unit) ? undefined : inSong(words.value[unit]).says)

/** Why a match wouldn't set a block, and what to do instead. */
export function whyNot(rack: Rack, unit: Unit): string {
  const { name } = BLOCKS[unit]
  if (rack.out.value.has(unit)) return `${name} is off, so switch it on first`
  if (rack.words.value[unit].word === SET.word) return `${name} is as far as meek goes, the rest may be your voice`
  return forYou(rack, unit) ?? (rack.known(unit) ? `${name} is as close as it gets` : `meek can’t tell, so set ${name} by ear`)
}

/** What a match has changed, and which of its blocks are left to you. The first word is no block, or the line could not be typed again. */
export function cameOf(before: Setup, { now, units, words, out, known }: Rack, { one, isStopped }: { one?: Unit | undefined; isStopped: boolean }): string {
  const changes = changesFrom(before, now(), one && [one])
  const set = changes.length > 0 ? `set ${listed(changes)}` : 'nothing left to set'
  if (isStopped) return changes.length > 0 ? `stopped, ${set}` : 'stopped'
  const left = units
    .filter((unit) => !out.value.has(unit) && (one ?? unit) === unit)
    .flatMap((unit) => {
      if (!known(unit)) return [`set ${BLOCKS[unit].name} by ear`]
      return words.value[unit].status === 'fix' ? [`${BLOCKS[unit].name} is still ${words.value[unit].word.toLowerCase()}`] : []
    })
  return [set, ...left].join(', ')
}
