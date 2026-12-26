import { type Desk, setOf } from './desk'
import { ALL, namesIn, perKind } from './kinds/all'
import type { Daw, Panel } from './kinds/kind'
import type { Unit } from './types'

export { q, widthOf } from './kinds/bands'
export type { Control, Daw, Panel } from './kinds/kind'

export const DAWS: { id: Daw; label: string }[] = [
  { id: 'reaper', label: 'REAPER' },
  { id: 'plugins', label: 'FabFilter + Valhalla' },
  { id: 'live', label: 'Ableton Live' },
]

type Show = (d: Desk, band: number) => Panel
const panelOf = <U extends Unit>(unit: U, daw: Daw): Show => (d, band) => ALL[unit].panels[daw](setOf(d, unit), band)
const panelsIn = (daw: Daw) => perKind((unit) => panelOf(unit, daw))

export const PANELS: Record<Daw, Record<Unit, Show>> = { reaper: panelsIn('reaper'), plugins: panelsIn('plugins'), live: panelsIn('live') }

/** Where each unit lives in a project: on the vocal's own track, or as a send on one of its own. */
export const TRACKS: { name: string; units: Unit[] }[] = [
  { name: 'Vocal track', units: namesIn(ALL).filter((unit) => !ALL[unit].isSend) },
  ...namesIn(ALL).filter((unit) => ALL[unit].isSend).map((unit) => ({ name: `${ALL[unit].title} track`, units: [unit] })),
]
