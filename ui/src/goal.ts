/** What each unit of a rack says before anyone touches it, and where meek would take them all. */
import type { Brain } from './brain'
import { BYPASS, UNITS, uses, without } from './desk'
import type { Report, Settings, Unit } from './types'
import { type Verdict, inSong, judge } from './verdict'

/** Core writes its settings in another order than the page does, and that is no difference. */
const inOrder = (_: string, value: unknown): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value
export const same = (a: unknown, b: unknown) => JSON.stringify(a, inOrder) === JSON.stringify(b, inOrder)
/** Whether everything around a unit is where meek would take it. The level comes last, so only its own place depends on it. */
export function isRight(others: Settings, goal: Settings, unit: Unit): boolean {
  const around = (s: Settings) => without(without(s, unit), 'level')
  return same(around(others), around(goal))
}

export type Words = Record<Unit, Verdict>
export const each = (word: (u: Unit) => Verdict): Words => ({ eq: word('eq'), comp: word('comp'), room: word('room'), delay: word('delay'), level: word('level') })

type Say = (r: Report, unit: Unit, s: Settings) => Verdict

/** What each unit says before anyone touches it: itself off, with the others where they should be. */
async function firstWords(brain: Brain, goal: Settings, say: Say): Promise<Words> {
  const word = async (unit: Unit) => {
    const rest = without(goal, unit)
    return say((await brain.play(rest)).report, unit, rest)
  }
  return { eq: await word('eq'), comp: await word('comp'), room: await word('room'), delay: await word('delay'), level: await word('level') }
}

/** What is right without a unit doesn't need it. The level then makes up for what that unit no longer does. */
async function trim(brain: Brain, recipe: Settings, fine: Unit[]): Promise<Settings> {
  const spare = fine.filter((u) => uses(recipe, u))
  const rest = spare.reduce(without, recipe)
  return spare.some((u) => u !== 'level') ? brain.solve(without(rest, 'level'), 'level') : rest
}

/** All that meek finds out about a vocal before anyone turns a knob. */
export async function firstHeard(brain: Brain, rig: ArrayBuffer) {
  const original = await brain.open(rig)
  const recipe = await brain.recipe()
  const after = (await brain.play(recipe)).report
  const bare = await brain.play(BYPASS, true)
  const own = each((u) => judge(bare.report, u))
  /** Your render with only its tone put right. What is still too much then was too much before it came here. */
  const toned = (await brain.play({ ...BYPASS, eq: recipe.eq })).report
  const render = each((u) => inSong(judge(toned, u)))
  /** Echoes fill the rests of a dry voice too, but it stays dry until it gets a reverb. */
  const say: Say = (r, u, s) => {
    const now = judge(r, u)
    return now.status === 'fix' && inSong(own[u]).word === 'Dry' && !uses(s, u) ? inSong(own[u]) : now
  }
  const first = await firstWords(brain, recipe, say)
  const fine = UNITS.filter((u) => inSong(first[u]).status === 'ok')
  return { original, after, bare, own, render, say, first, fine, goal: await trim(brain, recipe, fine) }
}
