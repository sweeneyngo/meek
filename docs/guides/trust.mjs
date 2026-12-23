// The guide "How far to trust it": what meek makes of worse and worse files, and of chains it doesn't have. Its words are
// in trust.md.
//   node docs/guides/trust.mjs    says where trust.md no longer agrees with core. The build holds its tables against what
//                                 it measures.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHAINS } from './chains.mjs'
import { readReadings } from './ears.mjs'
import { said } from './how.mjs'
import { pageModule } from './page-code.mjs'
import { run } from './sound.mjs'
import { FILES, inTurns, tryFiles } from './try-files.mjs'
import { read, report, staleNumbers } from './words.mjs'

const PAGE = 'docs/guides/trust.md'
const TRY = fileURLToPath(new URL('./try-chain.mjs', import.meta.url))
/** What try-chain.mjs cuts out of the song. */
const CHAIN_HEARD = [20, 28]
const UNITS = ['eq', 'comp', 'room', 'delay', 'level']
const LAMPS = ['EQ', 'compressor', 'reverb', 'delay', 'level']

/* ---------- what a perfect copy shows ---------- */
function signed(db) {
  const near = Number(db.toFixed(1))
  return `${near > 0 ? '+' : ''}${(near || 0).toFixed(1)} dB`
}
const QUIET = { state: 'quiet', text: null }

/**
 * One reading of the original out of some files, held against a perfect copy: right, wrong, or nothing said about it.
 * `far` is how far off it is, where 1 is the most that still counts as a match.
 */
function readIn({ name, keys }, { tone, delay, level, dynamics, space, rides, sections }) {
  if (name === 'tone') {
    if (!tone.fit) return QUIET
    return { state: tone.fit.bands.length ? 'wrong' : 'right', text: `${tone.fit.before.toFixed(1)} dB`, far: null }
  }
  if (name === 'delay') {
    const { status, orig, yours } = delay
    if (status === 'unknown') return QUIET
    // The song has one, so not to hear it is wrong too.
    if (!orig) return { state: 'wrong', text: 'missed', far: null }
    const state = status === 'ok' ? 'right' : 'wrong'
    if (!yours) return { state, text: `${orig.ms} ms`, far: null }
    // Another time, or louder than it should be, or slower to fade.
    const off = [(orig.ms / yours.ms - 1) / 0.05, (orig.level - yours.level) / 4, (orig.feedback - yours.feedback) / 3]
    const [time, louder, slower] = off.map(Math.abs)
    const far = Math.max(time, louder, slower)
    if (state === 'right' || time > 1) return { state, text: `${orig.ms} ms`, far }
    return { state, text: louder >= 1 ? signed(orig.level - yours.level) : `fades ${signed(orig.feedback - yours.feedback)}`, far } // prettier-ignore
  }
  const rows = keys.map((key) => [...dynamics, ...space].find((row) => row.key === key))
  const known = rows.filter(({ status }) => status !== 'unknown')
  if (!known.length) return QUIET
  const worst = known.reduce((a, b) => (Math.abs(b.diff / b.tol) > Math.abs(a.diff / a.tol) ? b : a))
  const jumps = rides.length > 0 || sections.some(({ status }) => status === 'fix')
  const wrong = name === 'swing' ? jumps : known.some(({ status }) => status === 'fix')
  return {
    state: wrong ? 'wrong' : 'right',
    text: signed(name === 'level' ? -level : -worst.diff),
    far: Math.abs(worst.diff / worst.tol),
  }
}

/** Every chain in a process of its own, a few at a time. */
const tryChains = (sounds) =>
  inTurns(CHAINS, 4, async (_, i) => {
    const { stdout } = await run(process.execPath, [TRY, String(i), sounds], { maxBuffer: 1e8 })
    return JSON.parse(stdout)
  })

/** Settings the way the style guide writes a chain. */
function chainOf(settings) {
  const has = (unit) => said(settings, unit) !== 'nothing to do'
  const step = (unit, name) => (has(unit) ? [`${name} ${said(settings, unit)}`] : [])
  const line = [...step('eq', 'eq'), ...step('comp', 'comp')].join(' | ')
  const sends = [...step('room', 'verb'), ...step('delay', 'echo')].map((send) => ` > ${send}`).join('')
  const moves = settings.moves.length ? `, ${settings.moves.length} volume moves` : ''
  return `${line}${sends} = ${said(settings, 'level')}${moves}`
}

export async function showTrust({ clip, sounds }, site) {
  const folder = join(site, 'sound')
  mkdirSync(folder, { recursive: true })
  const [{ readings }, { judge }] = [await readReadings(), await pageModule('verdict')]
  const tried = await tryFiles(clip)
  const mixed = await tryChains(folder)
  await clip('chain-music', sounds.music, CHAIN_HEARD)
  const files = tried.map(({ report: found, ...made }, i) => ({
    name: FILES[i].name,
    short: FILES[i].short,
    tiny: FILES[i].tiny,
    ...made,
    lamps: UNITS.map((unit) => judge(found, unit).word),
    readings: readings.map((one) => ({ name: one.name, ...readIn(one, found) })),
  }))
  const chains = mixed.map(({ settings, ...made }, i) => ({
    name: CHAINS[i].name,
    is: CHAINS[i].is,
    ...made,
    set: chainOf(settings),
  }))
  return { files, chains, lamps: LAMPS }
}

/* ---------- the same as text: for trust.md, and for the build's log ---------- */
const listed = (names) => (names.length ? names.join(', ') : 'nothing')
const inState = ({ readings }, state) => listed(readings.filter((one) => one.state === state).map(({ name }) => name))
const lampsSaid = ({ lamps }) => {
  const off = lamps.flatMap((word, i) => (word === 'Match' ? [] : [`${LAMPS[i]} ${word}`]))
  return off.length ? off.join(', ') : 'all Match'
}
const row = (...cells) => `| ${cells.join(' | ')} |`

/** The two tables of trust.md, as this build measured them. */
export function tablesOf({ files, chains }) {
  return {
    files: files.map(
      (one) =>
      row(one.name, one.left === null ? 'none' : `${Math.round(one.left)} dB`, inState(one, 'wrong'), inState(one, 'quiet'), lampsSaid(one)), // prettier-ignore
    ),
    chains: chains.map(
      (one) =>
      row(one.name, `\`${one.is.replaceAll('|', '\\|')}\``, `${one.before.toFixed(1)} dB`, `${one.after.toFixed(1)} dB`, lampsSaid(one)), // prettier-ignore
    ),
  }
}

/** How far a number of a table may be off, in dB: every encoder is a bit different. */
const ROOM = { files: 1.5, chains: 0.4 }
/** The lamp that shows a reading. */
const LAMP_OF = { evenness: 'compressor', tone: 'EQ', delay: 'delay', level: 'level', swing: 'level' }

/** Rows that trust.md no longer has as this build measured them. A reading right on its limit may be either way there. */
export function staleRows(trust) {
  const lines = read(PAGE).split('\n')
  const numbers = (line) => [...line.matchAll(/-?\d+(?:\.\d+)?(?= dB)/g)].map(Number)
  const tables = tablesOf(trust)
  const isNear = (line, now, room) => {
    const [a, b] = [numbers(line), numbers(now)]
    return a.length === b.length && a.every((db, i) => Math.abs(db - b[i]) <= room)
  }
  const cellsOf = (line) => line.replace(/^\| | \|$/g, '').split(' | ')
  /** What two lists in a cell don't share. */
  const between = (a, b) => {
    const [x, y] = [a, b].map((cell) => (/^(nothing|all Match)$/.test(cell) ? [] : cell.split(', ')))
    return [...x.filter((one) => !y.includes(one)), ...y.filter((one) => !x.includes(one))]
  }
  const files = tables.files.filter((now, i) => {
    const edge = trust.files[i].readings.filter(({ far }) => far > 0.85 && far < 1.15).map(({ name }) => name)
    const lamps = edge.map((name) => LAMP_OF[name] ?? 'reverb')
    const [name, , wrong, quiet, said] = cellsOf(now)
    return !lines.some((line) => {
      const cells = cellsOf(line)
      return (
        cells[0] === name &&
        isNear(line, now, ROOM.files) &&
        between(cells[2], wrong).every((one) => edge.includes(one)) &&
        cells[3] === quiet &&
        between(cells[4], said).every((one) => lamps.some((lamp) => one.startsWith(lamp)))
      )
    })
  })
  const words = (line) => line.replace(/-?\d+(?:\.\d+)? dB/g, '# dB')
  const chains = tables.chains.filter(
    (now) => !lines.some((line) => words(line) === words(now) && isNear(line, now, ROOM.chains)),
  )
  return [...files, ...chains]
}

/** Everything the two tests found, for the build's log. */
export function sayTrust(trust) {
  const cell = (value, width = 12) => String(value ?? '-').padStart(width)
  const { files, chains } = trust
  const { files: fileRows, chains: chainRows } = tablesOf(trust)
  return [
    `${'a perfect copy, against'.padEnd(24)}${files.map(({ short }) => cell(short)).join('')}`,
    `${'music left over'.padEnd(24)}${files.map(({ left }) => cell(left)).join('')}`,
    `${'lines found'.padEnd(24)}${files.map(({ lines }) => cell(lines)).join('')}`,
    ...files[0].readings.map(
      ({ name }, i) =>
        `${name.padEnd(24)}${files.map(({ readings }) => cell(`${readings[i].state === 'wrong' ? '! ' : ''}${readings[i].text ?? '-'}`)).join('')}`,
    ),
    ...fileRows,
    ...chainRows,
    ...chains.map(({ name, set }) => `${name}: ${set}`),
  ].join('\n')
}

/* ---------- the words, held against core ---------- */
const re = String.raw
const [COMPARE, SPACE] = ['compare', 'space'].map((name) => `crates/core/src/${name}.rs`)
/** What trust.md says with a number of core's in it, for `staleNumbers`. */
const REPEATED = [
  ['at least # dB over the music left over', COMPARE, re`if key == "tail_early" \{ # \}`],
  ['Its decay, its tone and its width take # dB', COMPARE, 'const TAIL_ROOM: f64 = #'],
  ['A band of the tone takes # dB', COMPARE, re`p\.band_snr\[b\] - p\.bleed_bands\[b\] >= #`],
  ['Over # s meek finds none', SPACE, re`\(frames\(0\.06\)\.\.frames\(#\)\)`],
]

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  report(staleNumbers(PAGE, REPEATED), `trust.md fits core: ${REPEATED.length} numbers`)
}
