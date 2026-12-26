/** What each unit of a rack says before anyone touches it, and where meek would take them all. */
import type { Brain } from './brain'
import { type Chain, FIVE, ID, UNITS, rested, soundOf, withSets, works } from './chain'
import type { Report, Unit } from './types'
import { type Verdict, inSong, judge } from './verdict'

/** Core writes its settings in another order than the page does, and that is no difference. */
const inOrder = (_: string, value: unknown): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value
export const same = (a: unknown, b: unknown) => JSON.stringify(a, inOrder) === JSON.stringify(b, inOrder)
/** Whether everything around a block is where meek would take it. The level comes last, so only its own place depends on it. */
export function isRight(others: Chain, goal: Chain, id: number): boolean {
  const around = (chain: Chain) => soundOf(chain.filter((b) => b.id !== id && b.unit !== 'level'))
  return same(around(others), around(goal))
}
/** Whether a chain asks for anything from a unit. */
export const uses = (chain: Chain, unit: Unit) => chain.some((b) => b.unit === unit && works(b))

export type Words = Record<Unit, Verdict>
export const each = (word: (u: Unit) => Verdict): Words => ({ eq: word('eq'), comp: word('comp'), room: word('room'), delay: word('delay'), level: word('level') })

type Say = (r: Report, unit: Unit, chain: Chain) => Verdict

/** What each unit says before anyone touches it: itself at rest, with the others where they should be. */
async function firstWords(brain: Brain, goal: Chain, say: Say): Promise<Words> {
  const word = async (unit: Unit) => {
    const rest = rested(goal, [unit])
    return say((await brain.play(rest)).report, unit, rest)
  }
  return { eq: await word('eq'), comp: await word('comp'), room: await word('room'), delay: await word('delay'), level: await word('level') }
}

/** What is right without a unit doesn't need it. The level then makes up for what that unit no longer does. */
async function trim(brain: Brain, recipe: Chain, fine: Unit[]): Promise<Chain> {
  const spare = fine.filter((u) => uses(recipe, u))
  const rest = rested(recipe, spare)
  return spare.some((u) => u !== 'level') ? withSets(rest, [await brain.solve(rest, ID.level)]) : rest
}

/** All that meek finds out about a vocal before anyone turns a knob. */
export async function firstHeard(brain: Brain, rig: ArrayBuffer) {
  const original = await brain.open(rig)
  const recipe = await brain.recipe(FIVE)
  const after = (await brain.play(recipe)).report
  const bare = await brain.play(FIVE, true)
  const own = each((u) => judge(bare.report, u))
  /** Your render with only its tone put right. What is still too much then was too much before it came here. */
  const toned = (await brain.play(rested(recipe, UNITS.filter((u) => u !== 'eq')))).report
  const render = each((u) => inSong(judge(toned, u)))
  /** Echoes fill the rests of a dry voice too, but it stays dry until it gets a reverb. */
  const say: Say = (r, u, chain) => {
    const now = judge(r, u)
    return now.status === 'fix' && inSong(own[u]).word === 'Dry' && !uses(chain, u) ? inSong(own[u]) : now
  }
  const first = await firstWords(brain, recipe, say)
  const fine = UNITS.filter((u) => inSong(first[u]).status === 'ok')
  return { original, after, bare, own, render, say, first, fine, goal: await trim(brain, recipe, fine) }
}
