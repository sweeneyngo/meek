import { BLOCKS } from '../blocks'
import { type Desk, UNITS } from '../desk'
import { type Given, readChoices } from './part'
import { type Block, blockOf } from './stamps'

/** Settings for blocks that are only drawn. */
const DESK: Desk = {
  eq: [{ kind: 'bell', freq: 420, gain: -5, bw: 1.4 }, { kind: 'high shelf', freq: 6000, gain: 6, bw: 1 }],
  comp: { threshold: -24, ratio: 4 },
  room: { decay: 1.4, send: -10, high_cut: 7000, low_cut: 200, width: 1 },
  delay: { ms: 370, level: -8, feedback: -5 },
  level: 4,
  riding: false,
}
/** How far a compressor turns a few words down. */
const CUT = Array.from({ length: 200 }, (_, i) => -9 * Math.max(0, Math.sin(i * 0.16) * Math.cos(i * 0.05)))

/** `comp`, and the word that it says. `off` switches it off. */
export function drawnBlock(name: string, word: string): Block | null {
  const unit = UNITS.find((one) => BLOCKS[one].name === name)
  if (!unit) return null
  return blockOf(unit, { desk: DESK, cut: CUT, word, isOn: word !== 'off' })
}

/** `vocal: eq dull, [comp] uneven, echo off` is a chain, with one of its blocks open. */
export function drawnChain(rest: string): Given | null {
  const read = readChoices(rest, true)
  const items = read?.items.map(({ name, about }) => drawnBlock(name, about)) ?? []
  return !read || items.includes(null) ? null : { label: read.label, items, modelValue: read.items.find(({ isOn }) => isOn)?.name }
}
