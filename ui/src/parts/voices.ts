import { clamp } from '../knobs'
import { loud, peaks } from '../pictures'
import type { Paint, Screen } from './screen'
import type { Color } from './themes'

/** A stretch of a song, from 0 at its start to 1 at its end. */
export type Stretch = { from: number; to: number }
/** How loud a voice gets in a stretch: 0 is nothing, 1 the top of the picture. */
export type Voice = (stretch: Stretch) => number
export type Voices = { original: Voice; you: Voice }

/** From the bottom of a picture to its top, in dB, and how much of that is over 0 dB: the loud words of the original. */
const RANGE = 34
const ROOM = 6
const heightOf = (db: number) => clamp(1 - (ROOM - db) / RANGE, 0, 1)

/** Lines across a picture of loudness, each as high as it stands for. */
export const LEVELS = [0, -12, -24].map((db) => ({ at: heightOf(db), label: `${db} dB` }))

/** Both voices from their loudness in dB, evenly spaced over the song. Without yours, there is only the original. */
export function voicesOf({ orig, yours }: { orig: readonly number[]; yours: readonly number[] | null }): Voices {
  const zero = loud(Float32Array.from(orig))
  const voice = (curve: readonly number[]): Voice => ({ from, to }) => {
    const [loudest = -Infinity] = peaks(curve, 1, from * curve.length, to * curve.length)
    return heightOf(loudest - zero)
  }
  return { original: voice(orig), you: voice(yours ?? []) }
}

/** A column of dots that gets thinner towards its end. */
function stack(screen: Screen, { x, y, way, length }: { x: number; y: number; way: 1 | -1; length: number }, color: Color, shade: number) {
  for (let i = 0; i < length; i++) screen.box({ x, y: y + way * i, w: 1, h: 1 }, color, (1.05 - (0.8 * i) / length) * shade)
}

/** The voice you don't hear steps back, and so does everything outside the part that repeats. */
const QUIET = { original: 0.55, you: 0.4 }
const OUTSIDE = 0.4

type Strip = { ear: keyof Voices; cuts: readonly number[]; repeats?: Stretch | undefined }

/** The whole song: the original above the middle line and you below it. `cuts` are where a part ends and the next begins. */
export function songOf({ original, you }: Voices, { ear, cuts, repeats = { from: 0, to: 1 } }: Strip): Paint {
  return (screen) => {
    const { w, h } = screen
    const middle = Math.floor(h / 2)
    for (const at of cuts) screen.column(at * w, 'line', 2)
    screen.row(middle, 'line', 2)
    for (let x = 0; x < w; x++) {
      const here = { from: x / w, to: (x + 1) / w }
      const strength = here.from >= repeats.from && here.from < repeats.to ? 1 : OUTSIDE
      const shade = (voice: keyof Voices) => strength * (ear === voice ? 1 : QUIET[voice])
      stack(screen, { x, y: middle - 1, way: -1, length: original(here) * (middle - 1) }, 'original', shade('original'))
      stack(screen, { x, y: middle + 1, way: 1, length: you(here) * (h - middle - 2) }, 'you', shade('you'))
    }
  }
}

/** The width of a bar with the gap after it, in dots. */
const BAR = 5

/** A stretch of the song moment by moment, as bars: you are filled, and the original is the line over them. */
export function momentsOf({ original, you }: Voices, stretch: Stretch, ear: keyof Voices): Paint {
  return (screen) => {
    const { w, h } = screen
    for (const { at } of LEVELS) screen.row(h * (1 - at), 'line')
    const bars = Math.max(1, Math.round(w / BAR))
    const size = (stretch.to - stretch.from) / bars
    for (let i = 0; i < bars; i++) {
      const here = { from: stretch.from + i * size, to: stretch.from + (i + 1) * size }
      const [yours, theirs] = [you(here), original(here)]
      screen.box({ x: i * BAR, y: h * (1 - yours), w: BAR - 1, h: h * yours }, 'you', ear === 'you' ? 0.55 : 0.3)
      if (theirs > 0) screen.box({ x: i * BAR, y: Math.floor(h * (1 - theirs)), w: BAR - 1, h: 2 }, 'original')
    }
  }
}
