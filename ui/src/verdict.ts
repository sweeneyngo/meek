/** What the kinds of blocks say of a report, and what to do about it. */
import { ALL, perKind } from './kinds/all'
import { inSong } from './kinds/judging'
import type { Verdict } from './kinds/kind'
import type { Band, Odd, Report, Unit } from './types'

export { withCuts } from './kinds/eq'
export { FLOOR, inSong } from './kinds/judging'
export type { Verdict } from './kinds/kind'

/** A part as you named it. Only plain words take a `the`: not `Verse 1`, `A` or `サビ`, nor what has one, as `The Drop`. */
const called = (part: string) => (/^(?!the\b)(?:[a-z]{2,}(?:[ '-]|$))+$/i.test(part) ? `the ${part}` : part)

/** What a unit says. If only one part is off, it names that part. */
export function judge(r: Report, unit: Unit): Verdict {
  const { judge: whole, hears, differs, besides } = ALL[unit]
  const song = whole(r)
  const odd = (r.odd ?? []).filter(({ key }) => hears.includes(key))
  const [worst] = odd
  if (!worst || !differs || besides?.(r, odd) === true) return song
  // In that part, the first reading from the top counts, as it does for a song.
  const first: Odd = hears.flatMap((key) => odd.filter((one) => one.key === key && one.part === worst.part))[0] ?? worst
  const part = called(worst.part)
  // What to do about it in the project: a unit here is set once for the whole song.
  const [how, change] = differs(part, first)
  return { status: 'fix', word: `Not in ${part}`, ask: `${how}. If that isn't on purpose, ${change} in your project`, song }
}

/** What stands on the block. A part has to wait while the unit still `helps` the whole song. */
export const shown = (v: Verdict, helps: boolean): Verdict => (helps ? inSong(v) : v)

/** The words for too little of what a unit adds. With any other one there is too much, or the wrong kind. */
const LACKS = new Set(Object.values(ALL).map(({ lacks }) => lacks))
const over = (v: Verdict) => v.status === 'fix' && !LACKS.has(v.word)

/** Whether what is wrong `now` came with the render, which says `own` by itself. */
export const inRender = (own: Verdict, now: Verdict) => over(own) && over(now)

/** What to do about a unit that already has too much, which nothing added here can take away. */
export const redo = (unit: Unit, v: Verdict, drop: boolean): string => `${v.ask ?? ALL[unit].redo}${drop ? ', then drop a new render' : ''}.`

/** What to know about a song whose original can't leave out the lines you haven't sung. */
export const outdated = (r: Report): string | null =>
  r.stale === true ? 'An older meek listened to this song, so the lines you haven’t sung still count. Add it once more to leave them out.' : null

/** What to know in your DAW beside a unit's settings, once they match. `asked` is the EQ meek asks for: how far a low cut is safe would contradict one. */
export const tips = (r: Report, asked: Band[] = []): Record<Unit, string[]> => perKind((unit) => ALL[unit].tips?.(r, asked) ?? [])
