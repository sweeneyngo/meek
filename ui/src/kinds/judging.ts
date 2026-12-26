/** What the kinds judge a report with. */
import type { Report, Row } from '../types'
import type { Verdict } from './kind'

export const MATCH: Verdict = { status: 'ok', word: 'Match' }
/** As far as meek goes, though it still differs. What is left may be the voice, so it is nothing to do. */
export const SET: Verdict = { status: 'ok', word: 'Set' }
export const EAR: Verdict = { status: 'unknown', word: 'By ear' }
export const FLOOR = -59.5

export const row = (r: Report, key: string): Row | undefined => [...r.dynamics, ...r.space].find((x) => x.key === key)
export const gap = (r: Report, key: string) => row(r, key)?.diff ?? 0

export const near = (x: Row) => x.status !== 'fix' || Math.abs(x.diff ?? 0) < 2 * x.tol

/** `[under, over]` for a reading that is off; null when it isn't. */
export function off(r: Report, key: string, [under, over]: readonly [string, string]): string | null {
  const x = row(r, key)
  if (x?.status !== 'fix' || x.diff === null) return null
  return x.diff < 0 ? under : over
}

/** What a unit says about the song as a whole, which is all that its knobs can change. */
export const inSong = (v: Verdict): Verdict => v.song ?? v

/** A part in which your voice differs, and which can only be put right by itself. */
export const voiceIn = (part: string, than: string, own: string): [string, string] => [`In ${part} your voice is ${than} than the original's`, `give that part its own ${own}`]

export const said = (when: boolean, text: string) => (when ? [text] : [])
