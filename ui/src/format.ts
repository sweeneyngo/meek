import type { Num } from './types'

/** The song there is under this name. A Mac takes `ONE` and `one` for the same folder, and so does meek. */
export const songThere = (songs: readonly string[], name: string) => songs.find((one) => one === name) ?? songs.find((one) => one.toLowerCase() === name.toLowerCase())

export const DASH = '–'

const minus = (s: string) => s.replace('-', '−')

export function num(x: Num, digits = 1): string {
  return x === null || !Number.isFinite(x) ? DASH : minus(x.toFixed(digits))
}

export function signed(x: Num, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return DASH
  const s = x.toFixed(digits)
  if (Number(s) === 0) return (0).toFixed(digits)
  return s.startsWith('-') ? minus(s) : `+${s}`
}

export function clock(t: number): string {
  const s = Math.round(Math.max(0, t))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A clock that runs: `0:25.2`. */
export function running(t: number): string {
  const tenths = Math.floor(Math.max(0, t) * 10)
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`
}

/** A time as a command has it: to a hundredth of a second, and no longer than it needs to be. `0:25`, `0:25.2`, `0:25.25`. */
export function stamp(t: number): string {
  const hundredths = Math.round(Math.max(0, t) * 100)
  const [whole = '', rest] = String((hundredths % 6000) / 100).split('.')
  return `${Math.floor(hundredths / 6000)}:${whole.padStart(2, '0')}${rest === undefined ? '' : `.${rest}`}`
}

/** Reads what `stamp` writes, or just a number of seconds. */
export function readTime(text: string): number | null {
  const [, minutes = '0', seconds] = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text) ?? []
  return seconds === undefined ? null : Math.round((Number(minutes) * 60 + Number(seconds)) * 100) / 100
}

export function hz(f: number): string {
  if (f < 1000) return `${Math.round(f)} Hz`
  return `${f >= 10000 ? Math.round(f / 1000) : Math.round(f / 100) / 10} kHz`
}

export function fileExt(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'wav'
}

/** What a browser's window for files offers. Without the videos, a karaoke that is one would be grey there, and on a phone there is no other way in. */
export const SOUNDS = 'audio/*,video/*,.wav,.flac,.mp3,.m4a,.ogg,.opus,.mp4,.mov,.webm,.mkv'

export const NAME_RULE = "use letters, digits, spaces and - _ . ( ) ' ! &"
export const SONG_NAME = /^(?!\.)[\p{L}\p{N} \-_.()'!&]{1,64}$/u

/** What to call a song, going by its file. */
export function songName(file: string): string {
  const bare = file.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} \-_.()'!&]+/gu, ' ')
  return Array.from(bare.replace(/^[. ]+/, '').replace(/ +/g, ' ')).slice(0, 64).join('').trim()
}
