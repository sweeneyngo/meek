import { hz, num, sentence, signed, stamp } from './format'
import type { Band, Echo, Report, Ride, Row } from './types'

export type Step =
  | { kind: 'level'; title: string; detail: string }
  | { kind: 'eq'; title: string; detail: string; bands: Band[] }
  | { kind: 'row'; title: string; detail: string }
  | { kind: 'delay'; title: string; detail: string }
  | { kind: 'section'; title: string; detail: string; start: number }
  | { kind: 'rides'; title: string; detail: string; rides: Ride[] }

export type Recipe = { steps: Step[]; tips: string[]; unknown: string[] }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const compared = (r: Row) => `${r.label}: original ${num(r.orig)}, yours ${num(r.yours)}`
const echo = (e: Echo) =>
  `every ${num(e.ms, 0)} ms (${e.note}), first echo ${num(e.level, 0)} dB under the phrase, repeats ${num(e.feedback, 0)} dB each`

function level(r: Report): Step[] {
  const row = r.dynamics.find((x) => x.key === 'level')
  if (row?.status !== 'fix') return []
  const detail = `Measured after the EQ below. Before EQ the gap is ${signed(r.level)} dB (95% interval ${signed(r.interval[0])} to ${signed(r.interval[1])}).`
  return [{ kind: 'level', title: sentence(row.advice), detail }]
}

function eq(r: Report): Step[] {
  const fit = r.tone.fit
  if (!fit || fit.bands.length === 0) return []
  return [
    {
      kind: 'eq',
      title: `EQ the vocal: ${plural(fit.bands.length, 'band', 'bands')}`,
      detail: `Matches the original's balance from ${hz(r.tone.floor_hz)} to ${hz(fit.top_hz)}: shape mismatch ${num(fit.before)} → ${num(fit.after)} dB rms.`,
      bands: fit.bands,
    },
  ]
}

function rows(r: Report): Step[] {
  return [...r.dynamics, ...r.space]
    .filter((x) => x.key !== 'level' && x.status === 'fix')
    .map((x) => ({ kind: 'row', title: sentence(x.advice), detail: compared(x) }))
}

function delay(r: Report): Step[] {
  const { orig, yours, status, advice } = r.delay
  if (status !== 'fix') return []
  if (orig === null) return [{ kind: 'delay', title: 'Remove the delay', detail: 'The original has no audible echoes in the phrase gaps.' }]
  const title = yours === null ? 'Add a delay send' : `Delay: ${advice}`
  return [{ kind: 'delay', title, detail: `The original echoes ${echo(orig)}.` }]
}

function sections(r: Report): Step[] {
  return r.sections
    .filter((x) => x.status === 'fix')
    .map((x) => ({
      kind: 'section',
      title: sentence(x.advice.replace('this section', x.name.length <= 2 ? `section ${x.name}` : x.name)),
      detail: `${stamp(x.start)}–${stamp(x.end)}: original ${signed(x.orig)} dB vs inst, yours ${signed(x.yours)} dB after the level change.`,
      start: x.start,
    }))
}

function rides(r: Report): Step[] {
  if (r.rides.length === 0) return []
  return [
    {
      kind: 'rides',
      title: `Ride ${plural(r.rides.length, 'phrase', 'phrases')}`,
      detail: 'Volume automation after the level change. Click one to hear it.',
      rides: r.rides,
    },
  ]
}

function tips(r: Report): string[] {
  const [lowest] = r.voice.yours
  return [
    r.voice.highpass !== null && lowest !== null ? `High-pass around ${num(r.voice.highpass, 0)} Hz: your lowest note is ${num(lowest, 0)} Hz.` : '',
    r.tone.pitched ? '' : 'No pitch found in one of the vocals, so the EQ fit starts at a fixed 500 Hz.',
    r.missing.length > 0 ? `${plural(r.missing.length, 'phrase', 'phrases')} skipped: yours is over 20 dB quieter there (a missing line, or bleed in the reference).` : '',
  ].filter((t) => t !== '')
}

function unknown(r: Report): string[] {
  const readings = [...r.dynamics, ...r.space].filter((x) => x.status === 'unknown').map((x) => `${x.label}: ${x.advice}`)
  return r.delay.status === 'unknown' ? [...readings, `Delay: ${r.delay.advice}`] : readings
}

export function recipe(r: Report): Recipe {
  return {
    steps: [level, eq, rows, delay, sections, rides].flatMap((make) => make(r)),
    tips: tips(r),
    unknown: unknown(r),
  }
}
