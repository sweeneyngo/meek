/** What each unit of a rack says before anyone touches it, and where meek would take them all. */
import type { Brain } from './brain'
import { uses, without } from './desk'
import type { Report, Settings, Unit } from './types'
import type { Verdict } from './verdict'

export type Words = Record<Unit, Verdict>
export const each = (word: (u: Unit) => Verdict): Words => ({ eq: word('eq'), comp: word('comp'), room: word('room'), delay: word('delay'), level: word('level') })

export type Say = (r: Report, unit: Unit, s: Settings) => Verdict

/** What each unit says before anyone touches it: itself off, with the others where they should be. */
export async function firstWords(brain: Brain, goal: Settings, say: Say): Promise<Words> {
  const word = async (unit: Unit) => {
    const rest = without(goal, unit)
    return say((await brain.play(rest)).report, unit, rest)
  }
  return { eq: await word('eq'), comp: await word('comp'), room: await word('room'), delay: await word('delay'), level: await word('level') }
}

/** What is right without a unit doesn't need it. The level then makes up for what that unit no longer does. */
export async function trim(brain: Brain, recipe: Settings, fine: Unit[]): Promise<Settings> {
  const spare = fine.filter((u) => uses(recipe, u))
  const rest = spare.reduce(without, recipe)
  return spare.some((u) => u !== 'level') ? brain.solve(without(rest, 'level'), 'level') : rest
}
