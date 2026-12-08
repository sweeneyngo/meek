import type { Num } from './types'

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

export function stamp(t: number): string {
  const tenths = Math.round(Math.max(0, t) * 10)
  const m = Math.floor(tenths / 600)
  return `${m}:${((tenths - m * 600) / 10).toFixed(1).padStart(4, '0')}`
}

export function clock(t: number): string {
  const s = Math.round(Math.max(0, t))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function hz(f: number): string {
  if (f < 1000) return `${Math.round(f)} Hz`
  return `${f >= 10000 ? Math.round(f / 1000) : Math.round(f / 100) / 10} kHz`
}

export function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function fileExt(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'wav'
}

export function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export const SONG_NAME = /^(?!\.)[\p{L}\p{N} \-_.()'!&]{1,64}$/u
