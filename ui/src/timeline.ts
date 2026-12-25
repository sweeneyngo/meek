import { clock } from './format'
import { OFF } from './line'
import type { Song } from './types'

/** Something in a song with a name. It goes from 0 at the song's start to 1 at its end. */
export type SongPart = { name: string; from: number; to: number }

/** A song's parts. Several of a kind get a number, as blocks do: `chorus.1` and `chorus.2`. So does one that is called `off`. */
export function partsOf({ sections, duration }: Pick<Song, 'sections' | 'duration'>): SongPart[] {
  const names = sections.map(([, , name]) => name.toLowerCase())
  return sections.map(([from, to], i) => {
    const name = names[i] ?? ''
    const isOne = name !== OFF && names.filter((other) => other === name).length === 1
    const nth = names.slice(0, i + 1).filter((other) => other === name).length
    return { name: isOne ? name : `${name}.${nth}`, from: from / duration, to: to / duration }
  })
}

type Piece = SongPart & { isSung: boolean }

const WHOLE: Piece = { name: 'song', from: 0, to: 1, isSung: true }
/** In a longer piece, words get too narrow to tell apart. In seconds. */
const LONGEST = 40
/** How much of a line makes a part one that is sung, in seconds. Of a short one, half is enough. */
const LEAST = 0.5

/** What the close-up goes through: every part, and a long one in even pieces. Where nobody sings at all, each counts as sung. */
export function piecesOf({ sections, duration, phrases }: Pick<Song, 'sections' | 'duration' | 'phrases'>): Piece[] {
  const parts = sections.length > 0 ? partsOf({ sections, duration }) : [WHOLE]
  const pieces = parts.flatMap(({ name, from, to }) => {
    const count = Math.max(1, Math.ceil(((to - from) * duration) / LONGEST))
    const edge = (i: number) => from + ((to - from) * i) / count
    return Array.from({ length: count }, (_, i) => ({ name, from: edge(i), to: edge(i + 1) }))
  })
  const isSung = ({ from, to }: SongPart) => phrases.some(([start, end]) => Math.min(end, to * duration) - Math.max(start, from * duration) >= Math.min(LEAST, (end - start) / 2))
  const nobody = !pieces.some(isSung)
  return pieces.map((piece) => ({ ...piece, isSung: nobody || isSung(piece) }))
}

/** The piece you are in. While nobody sings it is the next one with singing, unless you repeat the part you are in. After the last one it stays. */
export function pieceAt(at: number, pieces: readonly Piece[], isRepeating = false): SongPart {
  return pieces.find(({ to, isSung }) => to > at && (isSung || isRepeating)) ?? pieces.findLast(({ isSung }) => isSung) ?? WHOLE
}

/** The nearest time a command can name between two others, in seconds. It is just short of the second one, where something else begins. */
export function within(t: number, [from, to]: readonly [number, number]): number {
  const [first, last] = [Math.ceil(from * 100), Math.ceil(to * 100 - 1e-6) - 1]
  return Math.max(first, Math.min(last, Math.round(t * 100))) / 100
}

/** Times to write along a piece of the song, eight at most. */
export function timesOf({ from, to }: Omit<SongPart, 'name'>, duration: number): { at: number; label: string }[] {
  const [start, end] = [from * duration, to * duration]
  const step = [1, 2, 5, 10].find((seconds) => (end - start) / seconds <= 8) ?? 60
  const first = Math.ceil(start / step)
  const count = Math.max(0, Math.ceil(end / step) - first)
  return Array.from({ length: count }, (_, i) => (first + i) * step).map((t) => ({ at: (t - start) / (end - start), label: clock(t) }))
}
