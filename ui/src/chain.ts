/** The blocks of a chain: how each is set, what of that can be heard, and the same in `Settings` and for core. */
import { ALL, type Sets, type Unit } from './kinds/all'
import type { CoreBlock, CoreChain, Move, Own, Settings } from './types'

/** The five blocks of a song, in the order the sound takes. */
export const UNITS: Unit[] = ['eq', 'comp', 'room', 'delay', 'level']
export const BYPASS: Settings = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }

/** What every block has, whatever its kind. `came` is how it was set when core gave it something of its `own` in a part, see `ownOf`. */
type Its = { id: number; on: boolean; lock: boolean; own?: Own[]; came?: Readonly<Record<string, unknown>> }
/** One block. Whether it is on or locked is up to you, and meek only ever sets its knobs. */
export type Block<U extends Unit = Unit> = { [K in U]: Its & { unit: K; set: Sets[K] } }[U]
/** EQs and compressors in the order the sound takes, then the reverbs and echoes, and the one fader at the end. */
export type Chain = readonly Block[]

/** The ids core gives the five. Every other block gets one after these. */
export const ID: Record<Unit, number> = { eq: 1, comp: 2, room: 3, delay: 4, level: 5 }

const five = <U extends Unit>(unit: U, sets: Sets): Block<U> => ({ id: ID[unit], on: true, lock: false, unit, set: sets[unit] })

/** The five as `s` has them. What it leaves out sits at a usual value and does nothing. */
export function fromSettings(s: Settings): Chain {
  const sets: Sets = {
    eq: s.eq.length > 0 ? s.eq : ALL.eq.rest,
    comp: s.comp ?? ALL.comp.rest,
    room: s.room ?? ALL.room.rest,
    delay: s.delay ?? ALL.delay.rest,
    level: { level: s.level, riding: s.moves.length > 0, moves: s.moves },
  }
  return UNITS.map((unit) => five(unit, sets))
}
/** What a new song starts with. */
export const FIVE: Chain = fromSettings(BYPASS)

export function blockIn(chain: Chain, id: number): Block {
  const block = chain.find((one) => one.id === id)
  if (!block) throw new Error(`no block has the id ${id}`)
  return block
}

const isA = <U extends Unit>(unit: U) => (b: Block): b is Block & Block<U> => b.unit === unit
/** How the one of the five that is of this kind is set. A song without an echo has none, and then it rests. */
export const setIn = <U extends Unit>(chain: Chain, unit: U): Sets[U] => chain.find(isA(unit))?.set ?? ALL[unit].rest

/** Whether its knobs are anywhere that can be heard, also while it is off. */
const isDoing = <U extends Unit>({ unit, set }: Block<U>) => ALL[unit].isDoing(set)
/** Whether it changes the sound. */
export const works = (b: Block) => b.on && isDoing(b)

/** The same chain with some blocks set as they are in `to`, each found by its id. None of them goes on or off by that, and one the chain doesn't have is left out. */
export function withSets(chain: Chain, to: readonly Block[]): Chain {
  return chain.map((b) => {
    const next = to.find((one) => one.id === b.id)
    return next ? { ...next, on: b.on, lock: b.lock } : b
  })
}

const turnedDown = <U extends Unit>(b: Block<U>): Block<U> => ({ ...b, set: ALL[b.unit].untouched(b.set) })
/** The same knobs turned down until they change nothing: only the amounts are left to find. */
export const untouched = (chain: Chain): Chain => chain.map((b) => turnedDown(b))

const usual = <U extends Unit>(b: Block<U>): Block<U> => ({ ...b, set: ALL[b.unit].rest })
/** A block as core answers, with the usual knobs where it does nothing. Core leaves them where they stood, and then a mark would say your own ratio. Not if it does something in a part, which goes by them. */
export const asUsual = (b: Block): Block => (isDoing(b) || b.own ? b : usual(b))
/** The same chain with the blocks of some kinds doing nothing. */
export const rested = (chain: Chain, units: readonly Unit[]): Chain => chain.map((b) => (units.includes(b.unit) ? usual(b) : b))

/** The volume moves a chain has, also while they are off, and the same chain with other ones. */
export const movesIn = (chain: Chain): Move[] => setIn(chain, 'level').moves
export const withMoves = (chain: Chain, moves: Move[]): Chain => chain.map((b) => (b.unit === 'level' ? { ...b, set: { ...b.set, moves } } : b))

/** Those of them in use. */
export const ridden = ({ riding, moves }: Sets['level']) => (riding ? moves : [])

/** What a block adds to the settings. */
function partOf(b: Block): Partial<Settings> {
  if (b.unit === 'level') return { level: b.set.level, moves: ridden(b.set) }
  return { [b.unit]: b.set }
}
/** What can be heard, as far as `Settings` can say it: they have room for one of a kind, and that is the last one that works. */
export const toSettings = (chain: Chain): Settings => chain.filter(works).reduce<Settings>((s, b) => ({ ...s, ...partOf(b) }), BYPASS)

/** What two chains are compared by: only what can be heard, also if it is only in a part. A knob that does nothing yet makes no difference. */
export const soundOf = (chain: Chain) =>
  chain.flatMap((b) => {
    const own = b.on ? ownOf(b) : []
    if (!works(b) && own.length === 0) return []
    return [[b.id, b.unit === 'level' ? [b.set.level, ridden(b.set)] : b.set, ...(own.length > 0 ? [own] : [])]]
  })

type InCore<B = CoreBlock> = B extends CoreBlock ? Pick<B, 'kind' | 'set'> : never
/** How a block is set, as core writes it. It only hears of the volume moves in use. */
function setInCore(b: Block): InCore {
  switch (b.unit) {
    case 'eq':
      return { kind: 'eq', set: { bands: b.set } }
    case 'comp':
      return { kind: 'comp', set: b.set }
    case 'room':
      return { kind: 'verb', set: b.set }
    case 'delay':
      return { kind: 'echo', set: b.set }
    case 'level':
      return { kind: 'fader', set: { level: b.set.level, moves: ridden(b.set) } }
  }
}

/** Whether a knob, by core's name for it, is where it was when core gave the parts something. */
const isAsItCame = (b: Block, knob: string) => JSON.stringify(new Map<string, unknown>(Object.entries(setInCore(b).set)).get(knob)) === JSON.stringify(b.came?.[knob])

/**
 * What a block has of its own in the parts of the song, as far as that still counts. A knob that you turn is heard all through
 * the song, and so it is set: what meek gave a part there no longer counts. Turned back, it does. What meek gave a part of the other knobs stays.
 */
export function ownOf(b: Block): Own[] {
  const isTurned = (knob: string) => b.came?.[knob] !== undefined && !isAsItCame(b, knob)
  return (b.own ?? []).flatMap((own) => {
    const gone = (own.auto ?? []).filter(isTurned)
    if (gone.length === 0) return [own]
    const set = Object.fromEntries(Object.entries(own.set).filter(([knob]) => !gone.includes(knob)))
    const isEmpty = own.on === undefined && Object.keys(set).length === 0
    return isEmpty ? [] : [{ ...own, set, auto: (own.auto ?? []).filter((knob) => !gone.includes(knob)) }]
  })
}
/** How loud a send is, by core's name for it. */
const AMOUNT: Partial<Record<Unit, string>> = { room: 'send', delay: 'level' }
/** A send that your hand has turned off is off in every part. If it came as off, with some of it only in a part, it looks as it came, so this notes that you turned it. */
export function turnedOff(b: Block): Block {
  const amount = AMOUNT[b.unit]
  return b.came && amount && isAsItCame(b, amount) ? { ...b, came: { ...b.came, [amount]: null } } : b
}
/** The parts where a knob that you turned counts now, and not what meek gave them. */
export const evenedIn = (b: Block): string[] => (b.own ?? []).filter((own) => !ownOf(b).includes(own)).map(({ part }) => part)
/** A block with what another one has of its own in the parts. */
export const withOwn = (b: Block, { own = [], came }: Block): Block => ({ ...b, own, ...(came ? { came } : {}) })

/** The same block as core writes it. */
function toCoreBlock(b: Block): CoreBlock {
  const own = ownOf(b)
  return { id: b.id, on: b.on, lock: b.lock, ...(own.length > 0 ? { own } : {}), ...setInCore(b) }
}

export function fromCore(b: CoreBlock): Block {
  const its: Its = { id: b.id, on: b.on, lock: b.lock, ...(b.own ? { own: b.own, came: b.set } : {}) }
  switch (b.kind) {
    case 'eq':
      return { ...its, unit: 'eq', set: b.set.bands }
    case 'comp':
      return { ...its, unit: 'comp', set: b.set }
    case 'verb':
      return { ...its, unit: 'room', set: b.set }
    case 'echo':
      return { ...its, unit: 'delay', set: b.set }
    case 'fader':
      return { ...its, unit: 'level', set: { ...b.set, riding: b.set.moves.length > 0 } }
  }
}

const isSend = (b: Block) => ALL[b.unit].isSend
export function toCore(chain: Chain): CoreChain {
  const fader = chain.find(({ unit }) => unit === 'level')
  if (!fader) throw new Error('a chain ends at a fader')
  const [sends, others] = [chain.filter(isSend), chain.filter((b) => b !== fader && !isSend(b))]
  return { steps: others.map(toCoreBlock), sends: sends.map(toCoreBlock), fader: toCoreBlock(fader) }
}
