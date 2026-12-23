// The guide "What meek hears": its words from ears.md, held against the code.
//   node docs/guides/ears.mjs    says where the two no longer agree
import { fileURLToPath } from 'node:url'
import { pageModule } from './page-code.mjs'
import { round } from './song.mjs'
import { cut, loudnessIn, picture, spread } from './sound.mjs'
import { inTicks, partsOf, plain, read, report } from './words.mjs'

const GROUPS = ['While someone sings', 'After a line']
const FIELDS = ['Exactly', 'Close enough', 'Lamp', 'Tip', 'Turns', 'Stays quiet', 'In the code']
const FIELD = /^- \*\*([^*:]+):\*\* (.+)$/

/** One reading: what it listens to, and each of its fields by name. */
function reading({ name, blocks: [listens, fields = '', ...more] }, group) {
  const lines = fields.split('\n').map((line) => [line, FIELD.exec(line)])
  const unread = [...lines.filter(([, found]) => !found).map(([line]) => line), ...more]
  const said = Object.fromEntries(lines.filter(([, found]) => found).map(([, [, field, text]]) => [field, text]))
  return {
    name,
    group,
    unread,
    listens: plain(listens),
    exactly: said.Exactly,
    close: said['Close enough'],
    lamp: inTicks(said.Lamp ?? ''),
    tip: inTicks(said.Tip ?? '')[0] ?? null,
    turns: said.Turns,
    quiet: said['Stays quiet'] ?? null,
    keys: inTicks(said['In the code'] ?? ''),
    missing: FIELDS.filter((field) => !said[field] && !['Lamp', 'Tip', 'Stays quiet'].includes(field)),
    strange: Object.keys(said).filter((field) => !FIELDS.includes(field)),
  }
}

const readWords = () => {
  const page = read('docs/guides/ears.md')
  return GROUPS.flatMap((group) => partsOf(page, group).map((part) => reading(part, group)))
}

/* ---------- what the code says ---------- */
/** The rows of a report: core's own list, and the two readings that have a place of their own in it. */
function rowsInCore() {
  const [, list] = /pub const SCALARS: \[&str; \d+\] = \[([^\]]+)\]/.exec(read('crates/core/src/features.rs'))
  return [...[...list.matchAll(/"(\w+)"/g)].map(([, key]) => key), 'tone', 'delay']
}

/** Each row's room for error, from core's `tol`. */
function roomInCore() {
  const [, body] = /\nfn tol\(key: &str\) -> f64 \{([\s\S]+?)\n\}/.exec(read('crates/core/src/compare.rs'))
  const arms = [...body.matchAll(/((?:"\w+"(?:\s*\|\s*)?)+|_) => ([\d.]+)/g)]
  const rooms = Object.fromEntries(
    arms.flatMap(([, keys, room]) => keys.match(/\w+/g).map((key) => [key, Number(room)])),
  )
  return (key) => rooms[key] ?? rooms._
}

/** A report where everything matches, so that one thing at a time can be put off. */
const FINE = {
  dynamics: [],
  space: [],
  rides: [],
  sections: [],
  tone: { fit: { bands: [], by_band: [] } },
  delay: { status: 'ok', orig: null, yours: null },
  voice: { highpass: null },
}
const ECHO = { ms: 400, note: 'free time', level: -14, feedback: -8 }

/** Reports with one reading off, in every way it can be. */
function offBy(key) {
  if (key === 'tone') {
    return [6000, 1500, 300].flatMap((freq) =>
      [-6, 6].map((gap) => ({ ...FINE, tone: { fit: { bands: [{ gain: 6 }], by_band: [[freq, gap]] } } })),
    )
  }
  if (key === 'delay') {
    const pairs = [[ECHO, null], [ECHO, { ...ECHO, ms: 700 }], [null, ECHO]] // prettier-ignore
    return pairs.map(([orig, yours]) => ({ ...FINE, delay: { status: 'fix', orig, yours } }))
  }
  if (key === 'spread') return [{ ...FINE, rides: [{ start: 0, end: 1, db: 4 }] }]
  const row = (diff, yours) => ({ key, status: 'fix', orig: -20, yours, diff, tol: 1 })
  const ways = [row(-9, -29), row(9, -11)]
  // A reverb that isn't there at all has a word of its own.
  if (key === 'tail_early') ways.push(row(-40, -60))
  const place = key === 'width' || key.startsWith('tail') ? 'space' : 'dynamics'
  return ways.map((one) => ({ ...FINE, [place]: [one] }))
}

const UNITS = ['eq', 'comp', 'room', 'delay', 'level']

/** Every word the lamps say when only this reading is off, and the tips that come with it. */
function saidFor({ judge, tips }, key) {
  const reports = offBy(key)
  const verdicts = reports.flatMap((one) => UNITS.map((unit) => judge(one, unit)))
  return {
    words: new Set(verdicts.filter(({ status }) => status === 'fix').map(({ word }) => word)),
    tips: reports.flatMap((one) => Object.values(tips(one)).flat()),
  }
}

/* ---------- do they agree? ---------- */
const same = (a, b) => a.length === b.length && a.every((one) => b.includes(one))

function gapsIn(one, { verdict, rows, roomOf }) {
  const { name, unread, missing, strange, keys, lamp, tip, close } = one
  const said = keys.filter((key) => rows.includes(key)).map((key) => saidFor(verdict, key))
  const words = [...new Set(said.flatMap((each) => [...each.words]))]
  const room = /^([\d.]+) (?:dB|s)$/.exec(close ?? '')
  const off = room ? keys.filter((key) => roomOf(key) !== Number(room[1])) : []
  return [
    ...unread.map((line) => `has a line that can't be read: ${line}`),
    ...missing.map((field) => `doesn't say "${field}"`),
    ...strange.map((field) => `says "${field}", which no other reading does`),
    ...keys.filter((key) => !rows.includes(key)).map((key) => `is called ${key}, which core has no row for`),
    ...off.map((key) => `says ${close} is close enough, and core says ${roomOf(key)}`),
    ...(same(lamp, words)
      ? []
      : [`says the lamp reads ${lamp.join(', ') || 'nothing'}, and it reads ${words.join(', ') || 'nothing'}`]),
    ...(tip && !said.some((each) => each.tips.some((text) => text.startsWith(tip)))
      ? [`has a tip the page doesn't give: ${tip}`]
      : []),
  ].map((wrong) => `"${name}" ${wrong}`)
}

export async function readReadings() {
  const readings = readWords()
  const code = { verdict: await pageModule('verdict'), rows: rowsInCore(), roomOf: roomInCore() }
  const told = readings.flatMap(({ keys }) => keys)
  const wrong = [
    ...readings.flatMap((one) => gapsIn(one, code)),
    ...code.rows.filter((key) => !told.includes(key)).map((key) => `core reads ${key}, and ears.md doesn't say so`),
  ]
  return { readings, verdict: code.verdict, wrong }
}

/* ---------- what each reading hears in the demo song ---------- */
/** How long the pictures are, from just before a line to well into the rest after it. */
const SHOWN = 6
const BEFORE = 0.3
const FRAMES = 100
/** The three voices: the original's, yours as it came, and yours as meek sets it. */
const VOICES = ['original', 'you', 'set']
const each = (of) => Object.fromEntries(VOICES.map((voice) => [voice, of(voice)]))

/** Where core looks, read out of core, so that a picture never lights up another part than the one it reads. */
function whereCoreLooks() {
  const numbers = (path, pattern) => {
    const found = new RegExp(pattern).exec(read(path))
    if (!found) throw new Error(`${path} no longer has ${pattern}`)
    return found.slice(1).map(Number)
  }
  const [features, space] = ['crates/core/src/features.rs', 'crates/core/src/space.rs']
  const number = String.raw`([\d.]+)`
  // A band is named by its middle, and reaches a sixth of an octave either way.
  const bands = ([low, high]) => {
    const middles = Array.from({ length: 24 }, (_, i) => 1000 * 2 ** ((i - 11) / 3)).filter(
      (hz) => hz >= low && hz <= high,
    )
    return [middles[0] / 2 ** (1 / 6), middles.at(-1) * 2 ** (1 / 6)]
  }
  const range = (name) =>
    bands(numbers(features, String.raw`let ${name} = per_frame\(&band_range\(${number}, ${number}\)\)`))
  const inTail = (name) => bands(numbers(space, String.raw`${name}in_band\(${number}, ${number}\)`))
  const [start, end] = numbers(space, String.raw`\(end \+ frames\(${number}\), end \+ frames\(${number}\)\)`)
  const [early] = numbers(space, String.raw`let ring = mean_at\(&v\.k, w0 as isize, \(end \+ frames\(${number}\)\)`)
  const [last] = numbers(space, String.raw`let stop = nxt\.min\(end \+ frames\(${number}\)\)`)
  const [highs, lows] = [...read(space).matchAll(/rel\(in_band\(([\d.]+), ([\d.]+)\)\)/g)].map(([, a, b]) =>
    bands([Number(a), Number(b)]),
  )
  return {
    presence: range('presence'),
    esses: range('sib'),
    tail: [start, end],
    early: [start, early],
    fall: [start, last],
    middle: inTail('let mids = '),
    highs,
    lows,
  }
}

/** The line with the longest rest after it, in seconds: its start, its end, where the voice lets go, and the next. */
function pickLine({ spans, seconds }) {
  const all = spans.map(([start, end, held], i) => [start, end, held, spans[i + 1]?.[0] ?? seconds * FRAMES])
  const [start, end, held, next] = all
    .reduce((a, b) => (b[3] - b[2] > a[3] - a[2] ? b : a))
    .map((frame) => frame / FRAMES)
  return { start, end, held, next }
}

/** The value that this share of a list stays under, as core counts it. */
function percentile(list, share) {
  const sorted = list.toSorted((a, b) => a - b)
  const at = share * (sorted.length - 1)
  const [low, high] = [sorted[Math.floor(at)], sorted[Math.ceil(at)]]
  return low + (high - low) * (at % 1)
}

/** Neighbours of a list that pass, as pairs of where they start and end. */
function runs(list, passes) {
  const found = []
  list.forEach((value, i) => {
    if (!passes(value, i)) return
    if (found.at(-1)?.[1] === i) found.at(-1)[1] = i + 1
    else found.push([i, i + 1])
  })
  return found
}

/** What each reading listens to, as boxes: from and to in seconds of the picture, and low and high in Hz if it is a band. */
function whatIsLit({ line, looks, delay, shares }) {
  const { start, end, held, next } = line
  const after = ([from, to]) => [held + from, Math.min(held + to, next)]
  const whole = [[start, end]]
  const lag = delay.ms / 1000
  const same = (boxes) => each(() => boxes)
  return {
    level: same(whole),
    swing: same(whole),
    evenness: same([[start, held]]),
    presence: each((voice) => shares[voice].presence.map((moment) => [...moment, ...looks.presence])),
    esses: each((voice) => shares[voice].esses.map((moment) => [...moment, ...looks.esses])),
    width: same(whole),
    reverb: same([after(looks.early)]),
    decay: same([after(looks.fall)]),
    'reverb tone': same([looks.highs, looks.middle, looks.lows].map((band) => [...after(looks.tail), ...band])),
    'reverb width': same([after(looks.tail)]),
    delay: same([[held - lag, held], [held, held + lag], [held + lag, held + 2 * lag]]), // prettier-ignore
  }
}

/** Moments of a voice that are quieter than this don't count as sung, as in core's `measure`. */
function quietest(curve, spans) {
  return (
    percentile(
      spans.flatMap(([start, end]) => curve.slice(start, end)),
      0.95,
    ) - 20
  )
}

/** The moments of this line where the music buries the voice most, and where its esses stand out most. */
function momentsIn(voice, music, looks, counts) {
  const bands = [looks.presence, looks.esses]
  const [mine, theirs] = [loudnessIn(bands, voice), loudnessIn(bands, music)]
  const over = bands.map((_, b) => Array.from(mine[b], (db, i) => (counts(i) ? db - theirs[b][i] : null)))
  const [words, esses] = over.map((list) => list.filter((value) => value !== null))
  const [buried, sharp] = [percentile(words, 0.1), percentile(esses, 0.99)]
  const seconds = (list) => list.map(([from, to]) => [from / FRAMES, to / FRAMES])
  return {
    presence: seconds(runs(over[0], (value) => value !== null && value <= buried)),
    esses: seconds(runs(over[1], (value) => value !== null && value >= sharp)),
  }
}

/** What meek says about a report when it looks at one reading only: a lamp's word, or else core's advice. */
function saysAbout({ judge }, { name, keys, lamp }, { report }) {
  const only = (rows) => rows.filter(({ key }) => keys.includes(key))
  const [dynamics, space] = [only(report.dynamics), only(report.space)]
  const unsure = [...dynamics, ...space].find(({ status }) => status === 'unknown')
  if (unsure) return { word: null, advice: unsure.advice, unsure: true }
  const alone = { ...FINE, dynamics, space }
  if (name === 'swing') Object.assign(alone, { rides: report.rides, sections: report.sections })
  if (name === 'tone') alone.tone = report.tone
  if (name === 'delay') alone.delay = report.delay
  const off = UNITS.map((unit) => judge(alone, unit)).find(({ status }) => status === 'fix')
  if (lamp.length) return { word: off?.word ?? 'Match', advice: null }
  return { word: null, advice: dynamics[0].advice }
}

/** Numbers beside each other: the original's, yours as it came and as meek sets it. Null is not there. */
function numbersOf(key, { start, last }) {
  const rowOf = ({ report }) => [...report.dynamics, ...report.space].find((row) => row.key === key)
  const [mine, set] = [rowOf(start), rowOf(last)]
  const there = (value) => (value === null || value <= -59.5 ? null : value)
  const yours = ({ orig, yours: now, diff }) => (there(now) === null ? null : orig + diff)
  return {
    unit: key === 'tail_rt60' ? 's' : 'dB',
    original: there(mine.orig),
    you: yours(mine),
    set: yours(set),
    status: { you: mine.status, set: set.status },
  }
}

/** Loudness over 50 ms, the way core smooths it. */
function smooth(curve) {
  const power = Array.from(curve, (db) => 10 ** (db / 10))
  return power.map(
    (_, i) => 10 * Math.log10(power.slice(Math.max(0, i - 2), i + 3).reduce((a, b) => a + b, 0) / 5 || 1e-12),
  )
}

export async function showEars(song) {
  const { readings, verdict, wrong } = await readReadings()
  if (wrong.length) throw new Error(`ears.md and the code disagree:\n${wrong.join('\n')}`)
  const { sounds, start, steps, clip } = song
  const last = steps.at(-1)
  const looks = whereCoreLooks()
  const line = pickLine(song)
  const from = line.start - BEFORE
  const window = [from, from + SHOWN]
  const here = Object.fromEntries(Object.entries(line).map(([name, at]) => [name, at - from]))
  const near = (sound) => cut(sound, ...window)
  const voices = { original: near(sounds.voice), you: near(sounds.vocal), set: near(sounds.set) }
  const music = near(sounds.music)

  const inFrames = (curve) => smooth(curve.subarray(Math.round(from * FRAMES), Math.round((from + SHOWN) * FRAMES)))
  const loud = { original: inFrames(song.rig.original), you: inFrames(start.loud), set: inFrames(last.loud) }
  const whole = { original: song.rig.original, you: start.loud, set: last.loud }
  const shares = each((voice) => {
    const least = quietest(smooth(whole[voice]), song.spans)
    const counts = (i) => i >= here.start * FRAMES && i < here.end * FRAMES && loud[voice][i] > least
    return momentsIn(voices[voice], music, looks, counts)
  })
  const steady = each((voice) => {
    const moments = loud[voice].slice(Math.round(here.start * FRAMES), Math.round(here.held * FRAMES))
    const heard = moments.filter((db) => db > percentile(moments, 0.5) - 15)
    return [percentile(heard, 0.1), percentile(heard, 0.9)]
  })
  const { report } = start
  const size = { columns: 240, rows: 64 }
  const pictures = { original: picture(voices.original, size) }
  // Yours is quieter as it came. Its brightest dot is still its own loudest, so that the pictures can be compared.
  for (const voice of ['you', 'set']) pictures[voice] = picture(voices[voice], size)
  const fan = (sound, [a, b]) => spread(cut(sound, a, b), { columns: 64, rows: 36 })
  const rest = looks.tail.map((after) => here.held + after)

  await Promise.all([
    clip('ears-music', sounds.music, window),
    clip('ears-original', sounds.voice, window),
    clip('ears-you', sounds.vocal, window),
    clip('ears-set', sounds.set, window),
  ])
  const rounded = (list) => list.map((value) => round(value, 1))
  return {
    readings: readings.map(({ unread, missing, strange, ...one }) => ({
      ...one,
      says: { you: saysAbout(verdict, one, start), set: saysAbout(verdict, one, last) },
      numbers: one.keys
        .filter((key) => !['tone', 'delay'].includes(key))
        .map((key) => ({ key, ...numbersOf(key, { start, last }) })),
    })),
    seconds: SHOWN,
    line: here,
    pictures,
    lit: whatIsLit({ line: here, looks, delay: report.delay.orig, shares }),
    bands: { presence: looks.presence, esses: looks.esses, tone: [report.tone.floor_hz, 20000] },
    loud: each((voice) => rounded(loud[voice])),
    steady: each((voice) => rounded(steady[voice])),
    stereo: {
      width: each((voice) => fan(voices[voice], [here.start, here.end])),
      'reverb width': each((voice) => fan(voices[voice], rest)),
    },
    lines: report.phrases.map(({ orig, yours, start: from, end: to }, i) => ({
      part: song.sections.findLastIndex(([a]) => a <= (from + to) / 2),
      original: round(orig, 1),
      you: round(yours + report.level, 1),
      set: round(last.report.phrases[i].yours + last.report.level, 1),
    })),
    parts: song.sections.map(([, , name]) => name.toLowerCase()),
    tone: {
      floor: report.tone.floor_hz,
      original: rounded(start.tone.orig),
      you: rounded(start.tone.yours),
      set: rounded(last.tone.yours),
      apart: { you: round(report.tone.fit.before, 1), set: round(last.report.tone.fit.before, 1) },
      eq: last.settings.eq,
    },
    delay: { original: report.delay.orig, you: report.delay.yours, set: last.report.delay.yours },
    voice: report.voice,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { readings, wrong } = await readReadings()
  report(
    wrong,
    `the readings fit: ${readings.length} of them, with ${readings.flatMap(({ lamp }) => lamp).length} words for the lamps`,
  )
}
