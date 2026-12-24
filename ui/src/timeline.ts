import { clock } from './format'
import type { Song } from './types'

/** Something in a song with a name. It goes from 0 at the song's start to 1 at its end. */
export type SongPart = { name: string; from: number; to: number }

/** A song's parts. Several of a kind get a number, as blocks do: `chorus.1` and `chorus.2`. */
export function partsOf({ sections, duration }: Pick<Song, 'sections' | 'duration'>): SongPart[] {
  const names = sections.map(([, , name]) => name.toLowerCase())
  return sections.map(([from, to], i) => {
    const name = names[i] ?? ''
    const isOne = names.filter((other) => other === name).length === 1
    const nth = names.slice(0, i + 1).filter((other) => other === name).length
    return { name: isOne ? name : `${name}.${nth}`, from: from / duration, to: to / duration }
  })
}

const WHOLE: SongPart = { name: 'song', from: 0, to: 1 }
/** In a longer piece, words get too narrow to tell apart. In seconds. */
const LONGEST = 40

/** What the close-up goes through: every part with singing in it, and a long one in even pieces. */
export function piecesOf({ sections, duration, phrases }: Pick<Song, 'sections' | 'duration' | 'phrases'>): SongPart[] {
  const parts = sections.length > 0 ? partsOf({ sections, duration }) : [WHOLE]
  const pieces = parts.flatMap(({ name, from, to }) => {
    const count = Math.max(1, Math.ceil(((to - from) * duration) / LONGEST))
    const edge = (i: number) => from + ((to - from) * i) / count
    return Array.from({ length: count }, (_, i) => ({ name, from: edge(i), to: edge(i + 1) }))
  })
  const middles = phrases.map(([start, end]) => (start + end) / 2 / duration)
  const sung = pieces.filter(({ from, to }) => middles.some((at) => at >= from && at < to))
  return sung.length > 0 ? sung : pieces
}

/** The piece you are in, or the next one while nobody sings. After the last one it stays. */
export const pieceAt = (at: number, pieces: readonly SongPart[]): SongPart => pieces.find(({ to }) => to > at) ?? pieces.at(-1) ?? WHOLE

/** Times to write along a piece of the song, eight at most. */
export function timesOf({ from, to }: Omit<SongPart, 'name'>, duration: number): { at: number; label: string }[] {
  const [start, end] = [from * duration, to * duration]
  const step = [1, 2, 5, 10].find((seconds) => (end - start) / seconds <= 8) ?? 60
  const first = Math.ceil(start / step)
  const count = Math.max(0, Math.ceil(end / step) - first)
  return Array.from({ length: count }, (_, i) => (first + i) * step).map((t) => ({ at: (t - start) / (end - start), label: clock(t) }))
}
