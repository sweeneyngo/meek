/** What the plug-ins of a DAW are put together from. */
import type { Control, Knob } from './kind'
import { SILENT, db, place, reaching } from './scale'

const quiet = (v: number) => (v <= SILENT + 0.2 ? '−inf dB' : db(v))
export const full = (f: number) => `${Math.round(f)} Hz`

/** A control that sits where one of the rack's own knobs does. */
export function like<S>(knob: Knob<S>, now: S, name: string, more: { value?: string; band?: number; rough?: boolean } = {}): Control {
  const v = knob.get(now, more.band ?? 0)
  const { value = knob.show(v), rough = false } = more
  return { name, value, at: place(reaching(knob, v), v), rough }
}

export const only = (name: string, value: string): Control => ({ name, value })
export const set = (name: string, value: string, at: number): Control => ({ name, value, at })
export const send = <S>(knob: Knob<S>, now: S) => like(knob, now, 'Send', { value: quiet(knob.get(now, 0)) })
