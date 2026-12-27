/** The blocks on their way to a finished song and back: what goes out to meek, how they are set by its answer, and how they were left when the song is opened again. */
import { type Block, type Chain, fromCore, ridden, toCore, withSets, works } from './chain'
import type { Setup } from './rack'
import type { CoreChain, Finished, Mine, Unit, Wanted, YourFader } from './types'

/** How everything is set, and which blocks you keep as they are. */
export type Left = { setup: Setup; held: ReadonlySet<Unit> }

/** Whether core leaves a block as it is. Of a fader it hears what is yours. */
const isLocked = ({ lock, unit }: Block, { setup: { yours }, held }: Left) => lock || (unit !== 'level' && (yours.has(unit) || held.has(unit)))
/** What goes out: your blocks and those you keep are locked, and the fader goes by `yours`, because its moves can be found beside a level of yours. A fader that you keep has both. */
export function wantedOf(left: Left): Pick<Wanted, 'chain' | 'yours' | 'mine'> {
  const { setup: { chain, yours }, held } = left
  const idsOf = (units: ReadonlySet<string>) => chain.filter(({ unit }) => units.has(unit)).map(({ id }) => id)
  return {
    chain: toCore(chain.map((b): Block => ({ ...b, lock: isLocked(b, left) }))),
    yours: faderOf({ chain, yours }, held.has('level')),
    mine: { blocks: idsOf(yours), moves: yours.has('moves'), keeps: idsOf(held) },
  }
}
function faderOf({ chain, yours }: Pick<Setup, 'chain' | 'yours'>, isHeld: boolean): YourFader {
  const fader = chain.find((b) => b.unit === 'level')
  if (fader?.unit !== 'level') return {}
  if (isHeld) return { level: fader.set.level, moves: ridden(fader.set) }
  return { ...(yours.has('level') ? { level: fader.set.level } : {}), ...(yours.has('moves') ? { moves: [] } : {}) }
}

const blocksOf = ({ steps, sends, fader }: CoreChain) => [...steps, ...sends, fader].map(fromCore)

/** Every block as the finished song has it. What is off, yours or kept is still that. */
export function setBy(from: Left, answer: CoreChain): Setup {
  const { setup: was, held } = from
  // A block that core has left alone only comes back with what still counts of its parts. Turned back, the rest counts again.
  const left = was.chain.filter((b) => isLocked(b, from)).map(({ id }) => id)
  const set = withSets(was.chain, blocksOf(answer).filter(({ id }) => !left.includes(id)))
  // Moves that you switched off are still there to be switched on.
  const kept = was.yours.has('moves') || held.has('level') ? withYourMoves(set, was.chain) : set
  // A block that you keep and never touched does nothing, and is not set by this.
  return { chain: kept, live: new Set([...was.live, ...kept.filter(({ on, unit }) => on && !held.has(unit)).map(({ unit }) => unit)]), yours: was.yours }
}
const withYourMoves = (chain: Chain, was: Chain): Chain =>
  chain.map((b) => {
    const old = was.find(({ id }) => id === b.id)
    return b.unit === 'level' && old?.unit === 'level' ? { ...b, set: { ...old.set, level: b.set.level } } : b
  })

/** An older meek only kept which blocks were locked. */
const locksIn = (blocks: readonly Block[]): Mine => ({ blocks: blocks.filter(({ lock }) => lock).map(({ id }) => id), moves: false, keeps: [] })

/** How a finished song left the blocks of a take that was opened anew: how each is set and whether it is on, whose it is, and which you keep. */
export function leftBy(start: Setup, { chain, mine }: Pick<Finished, 'chain' | 'mine'>): Left {
  const answered = blocksOf(chain)
  const { blocks, moves, keeps } = mine ?? locksIn(answered)
  const unitsOf = (ids: readonly number[]) => start.chain.filter(({ id }) => ids.includes(id)).map(({ unit }) => unit)
  const [yours, held] = [new Set([...unitsOf(blocks), ...(moves ? (['moves'] as const) : [])]), new Set(unitsOf(keeps))]
  const isOn = (b: Block) => answered.find(({ id }) => id === b.id)?.on ?? b.on
  const set = withSets(start.chain, answered).map((b): Block => ({ ...b, on: isOn(b) }))
  const areMovesOff = answered.every((b) => b.unit !== 'level' || !b.set.riding) && (moves || held.has('level'))
  const left = areMovesOff ? withYourMoves(set, start.chain) : set
  const isTouched = (b: Block) => yours.has(b.unit) || works({ ...b, on: true }) || (b.on && !held.has(b.unit))
  return { setup: { chain: left, live: new Set(left.filter(isTouched).map(({ unit }) => unit)), yours }, held }
}
