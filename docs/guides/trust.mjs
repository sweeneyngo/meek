// The guide "How far to trust it": what meek makes of worse and worse files, and of chains it doesn't have. Its words are
// in trust.txt.
//   node docs/guides/trust.mjs             says where trust.txt no longer agrees with core
//   node docs/guides/trust.mjs <folder>    and with what the build in that folder measured
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHAINS } from './chains.mjs'
import { readReadings } from './ears.mjs'
import { said } from './how.mjs'
import { pageModule } from './page-code.mjs'
import { run } from './sound.mjs'
import { FILES, inTurns, tryFiles } from './try-files.mjs'
import { read, report, staleNumbers } from './words.mjs'

const PAGE = 'tests/contracts/trust.txt'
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
function readIn({ name, keys }, { tone, delay, dynamics, space, rides, sections }) {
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
    const later = `${orig.ms > yours?.ms ? '+' : ''}${yours ? orig.ms - yours.ms : orig.ms} ms`
    if (!yours) return { state, text: later, far: null }
    // Another time, or louder than it should be, or slower to fade.
    const off = [(orig.ms / yours.ms - 1) / 0.05, (orig.level - yours.level) / 4, (orig.feedback - yours.feedback) / 3]
    const [time, louder, slower] = off.map(Math.abs)
    const far = Math.max(time, louder, slower)
    if (state === 'right' || time > 1) return { state, text: later, far }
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
    text: signed(-worst.diff),
    // Swing is judged line by line, and not by its number.
    far: name === 'swing' ? null : Math.abs(worst.diff / worst.tol),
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
  const count = settings.moves.length
  const moves = count ? `, ${count} volume move${count > 1 ? 's' : ''}` : ''
  return `${line}${sends} = ${said(settings, 'level')}${moves}`
}

export async function showTrust({ clip, sounds }, site) {
  const folder = join(site, 'sound')
  mkdirSync(folder, { recursive: true })
  const [{ readings }, { judge }] = [await readReadings(), await pageModule('verdict')]
  const tried = await tryFiles(clip)
  const mixed = await tryChains(folder)
  // All of what meek set, so that the build's log is enough to make a mix again.
  mixed.forEach(({ settings }, i) => console.log(`${CHAINS[i].name}: ${JSON.stringify(settings)}`))
  await clip('chain-music', sounds.music, CHAIN_HEARD)
  const files = tried.map(({ report: found, ...made }, i) => ({
    name: FILES[i].name,
    short: FILES[i].short,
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
  // One dB more than the textbook chain, which meek has itself.
  const close = chains[0].after + 1
  return { files, chains, close, unnoticed: unnoticedIn({ chains, close }), lamps: LAMPS }
}

/* ---------- the same as text: for trust.txt, and for the build's log ---------- */
const listed = (names) => (names.length ? names.join(', ') : 'nothing')
const inState = ({ readings }, state) => readings.filter((one) => one.state === state).map(({ name }) => name)
const lampsSaid = ({ lamps }) => {
  const off = lamps.flatMap((word, i) => (word === 'Match' ? [] : [`${LAMPS[i]} ${word}`]))
  return off.length ? off.join(', ') : 'all Match'
}
const row = (...cells) => `| ${cells.join(' | ')} |`
/** Lines that meek hears too many or too few of. The singer's own track has them all. */
const linesOff = ({ lines }, own) => (lines === own.lines ? [] : [`${lines} lines for ${own.lines}`])

/** What a block says when it asks for nothing. */
const DONE = ['Match', 'Set']
/** Mixes that are not close although no block asks for anything, so meek doesn't notice. */
const unnoticedIn = ({ chains, close }) =>
  chains.filter(({ after, lamps }) => after > close && lamps.every((word) => DONE.includes(word))).map(({ name }) => name)

/** The two tables of trust.txt, and a sentence under the second, as this build measured them. */
export function tablesOf({ files, chains, unnoticed }) {
  return {
    files: files.map(
      (one) =>
      row(one.name, one.left === null ? 'none' : `${Math.round(one.left)} dB`, listed([...inState(one, 'wrong'), ...linesOff(one, files[0])]), listed(inState(one, 'quiet')), lampsSaid(one)), // prettier-ignore
    ),
    chains: chains.map(
      (one) =>
      row(one.name, `\`${one.is.replaceAll('|', '\\|')}\``, `${one.before.toFixed(1)} dB`, `${one.after.toFixed(1)} dB`, lampsSaid(one)), // prettier-ignore
    ),
    said: [`Not close, although no block asks for anything: ${listed(unnoticed)}.`],
  }
}

/** How far a number of a table may be off, in dB: every encoder is a bit different. */
const ROOM = { files: 1.5, chains: 0.4 }
/** The lamp that shows a reading, if one does. */
const LAMP_OF = {
  evenness: 'compressor',
  tone: 'EQ',
  delay: 'delay',
  level: 'level',
  width: 'reverb',
  reverb: 'reverb',
  'reverb tone': 'reverb',
  'reverb width': 'reverb',
}

const cellsOf = (line) => line.replace(/^\| | \|$/g, '').split(' | ')
/** The rows of the table under a heading of trust.txt. */
function tableUnder(heading) {
  const [, part = ''] = read(PAGE).split(`\n## ${heading}\n`)
  const lines = part.split('\n## ')[0].split('\n')
  return lines.filter((line) => line.startsWith('| ')).slice(1)
}
const numbers = (line) => [...line.matchAll(/-?\d+(?:\.\d+)?(?= dB)/g)].map(Number)
const isNear = (line, now, room) => {
  const [a, b] = [numbers(line), numbers(now)]
  return a.length === b.length && a.every((db, i) => Math.abs(db - b[i]) <= room)
}
/** What two lists in a cell don't share. */
function between(a, b) {
  const [x, y] = [a, b].map((cell) => (/^(nothing|all Match)$/.test(cell) ? [] : cell.split(', ')))
  return [...x.filter((one) => !y.includes(one)), ...y.filter((one) => !x.includes(one))]
}

/** Whether a row about files still holds. A reading right on its limit may be either way in it, and so may its lamp. */
function fitsFile(line, now, { readings }) {
  const edge = readings.filter(({ far }) => far > 0.85 && far < 1.15).map(({ name }) => name)
  const lamps = edge.flatMap((name) => LAMP_OF[name] ?? [])
  const [a, b] = [line, now].map(cellsOf)
  return (
    a[0] === b[0] &&
    isNear(a[1], b[1], ROOM.files) &&
    between(a[2], b[2]).every((one) => edge.includes(one)) &&
    a[3] === b[3] &&
    between(a[4], b[4]).every((one) => lamps.some((lamp) => one.startsWith(`${lamp} `)))
  )
}
function fitsChain(line, now) {
  const [a, b] = [line, now].map(cellsOf)
  const same = [0, 1, 4].every((i) => a[i] === b[i])
  return same && [2, 3].every((i) => isNear(a[i], b[i], ROOM.chains))
}

/** What trust.txt no longer says as this build measured it: its two tables, row by row, and what it says under the second. */
export function staleRows(trust) {
  const now = tablesOf(trust)
  const [files, chains] = [tableUnder('Files'), tableUnder('Mixes')]
  const fits =
    files.length === now.files.length &&
    chains.length === now.chains.length &&
    now.files.every((row, i) => fitsFile(files[i], row, trust.files[i])) &&
    now.chains.every((row, i) => fitsChain(chains[i], row)) &&
    now.said.every((sentence) => read(PAGE).includes(sentence))
  return fits ? [] : [...now.files, '', ...now.chains, '', ...now.said]
}

/** Everything the two tests found, for the build's log. */
export function sayTrust(trust) {
  const cell = (value, width = 18) => String(value ?? '-').padStart(width)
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
/** What trust.txt says with a number of core's in it, for `staleNumbers`. */
const REPEATED = [
  ['at least # dB over the music left over', COMPARE, 'const REVERB_ROOM: f64 = #'],
  ['Its tone takes # dB', COMPARE, 'const TAIL_ROOM: f64 = #'],
  ['Its decay and its width take # dB', COMPARE, 'const DECAY_ROOM: f64 = #'],
  ['its sides have to be # dB over the music by themselves', COMPARE, 'const REVERB_ROOM: f64 = #'],
  ['A band of the tone takes # dB', COMPARE, re`p\.band_snr\[b\] - left\[b\] >= #`],
  ['they have to fall by at least # dB each', COMPARE, 'const ECHO_FALL: f64 = #'],
  ['So meek goes # of the way', 'crates/core/src/tone.rs', 'pub const SHARE: f64 = #'],
  ['Over # s meek finds none', SPACE, re`frames\(0\.06\)\.\.frames\(#\)`],
]

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , built] = process.argv
  const wrong = [
    ...staleNumbers(PAGE, REPEATED),
    ...staleNumbers('docs/guides/trust.js', [['So the EQ goes # of the way', 'crates/core/src/tone.rs', 'pub const SHARE: f64 = #']]),
  ]
  if (built) {
    const [, trust] = /^const TRUST = (.*)$/m.exec(readFileSync(join(built, 'guides/data.js'), 'utf8'))
    const rows = staleRows(JSON.parse(trust))
    if (rows.length)
      wrong.push('trust.txt no longer has what this build measured. This is what it should have:', ...rows)
  }
  report(wrong, `trust.txt fits core: ${REPEATED.length} numbers${built ? ', and both tables' : ''}`)
}
