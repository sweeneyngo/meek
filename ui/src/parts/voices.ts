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

/** What a file has in it, each as loud as it is over the song, in dB. */
export type InFile = { music?: readonly number[] | undefined; voice?: readonly number[] | undefined; color: 'original' | 'you' }
/** With `isGhost` it is one that isn't there yet. `heard` is how far meek has listened, from 0 to 1. */
type Shown = { isGhost?: boolean; heard?: number }
/** Music is drawn lower than a voice, so that the voice stands out of it. */
const MUSIC = { height: 0.62, shade: 0.42 }
const VOICE = { height: 1.1, shade: 0.8 }
const GHOST = { music: 0.25, voice: 0.55 }
/** What is left of the shade of what meek hasn't heard yet. */
const UNHEARD = 0.35
/** What is left of a voice where nobody sings. */
const LEFT = 0.12

const heardIn = (curve: readonly number[] = []) => voicesOf({ orig: curve, yours: null }).original

/** A sound file by what is in it: the music, and a voice over it in the color of whoever sings. */
export function fileOf({ music, voice, color }: InFile, { isGhost = false, heard = 1 }: Shown = {}): Paint {
  const [low, high] = [heardIn(music), heardIn(voice)]
  const inks = isGhost ? ({ music: 'line', voice: 'line' } as const) : ({ music: 'dim', voice: color } as const)
  const shades = isGhost ? GHOST : { music: MUSIC.shade, voice: VOICE.shade }
  return (screen) => {
    const { w, h } = screen
    const middle = Math.floor(h / 2)
    const column = (x: number, share: number, ink: Color, shade: number) => {
      const tall = Math.round(Math.min(share, 0.97) * (middle - 1))
      screen.box({ x, y: middle - tall, w: 1, h: 2 * tall }, ink, shade)
    }
    if (!music) screen.row(middle, 'line', 2)
    for (let x = 0; x < w; x++) {
      const here = { from: x / w, to: (x + 1) / w }
      const strength = here.from < heard ? 1 : UNHEARD
      column(x, MUSIC.height * low(here), inks.music, strength * shades.music)
      if (high(here) > LEFT) column(x, VOICE.height * high(here), inks.voice, strength * shades.voice)
    }
  }
}

/** The lines of a made-up song: eight, a rest, and four more. Where each begins, as a share of the song, and how long one is. */
const LINES = [...Array(12).keys()].map((i) => 0.108 + 0.0557 * i + (i < 8 ? 0 : 0.1115))
const LINE = 0.0445
const POINTS = 512
const curve = (at: (x: number, i: number) => number) => Array.from({ length: POINTS }, (_, i) => at(i / POINTS, i))
/** Up and down a little, always the same. */
const uneven = (i: number, by: number) => by * Math.abs(Math.sin(i * 12.9898))
const MADE_UP = {
  music: curve((_, i) => (i % 7 === 0 ? -8 : -12) - uneven(i, 3)),
  voice: curve((x, i) => (LINES.some((from) => x >= from && x < from + LINE) ? -6 - uneven(i, 2) : -90)),
}
/** What a file looks like that isn't there yet, from a made-up song. */
export const ghostOf = (what: 'original' | 'off-vocal' | 'you'): InFile => ({
  music: what === 'you' ? undefined : MADE_UP.music,
  voice: what === 'off-vocal' ? undefined : MADE_UP.voice,
  color: what === 'you' ? 'you' : 'original',
})

/** Where the original is louder than its off-vocal by more than this, against how the two stand elsewhere, somebody sings. In dB. */
const OVER = 1.5
/** The singer in an original, as loud as what it has over its off-vocal. That one starts `later` by so many points. */
export function singerIn(original: readonly number[], music: readonly number[], later: number): number[] {
  const over = original.map((db, i) => db - (music[i + Math.round(later)] ?? db))
  const usual = over.toSorted((a, b) => a - b)[Math.floor(over.length / 4)] ?? 0
  return original.map((db, i) => {
    const more = (over[i] ?? 0) - usual
    return more > OVER ? db + 10 * Math.log10(1 - 10 ** (-more / 10)) : -120
  })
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
