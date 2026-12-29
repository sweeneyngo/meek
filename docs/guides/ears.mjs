// The guide "What meek hears": its words from ears.txt, held against the code.
//   node docs/guides/ears.mjs    says where the two no longer agree
import { fileURLToPath } from 'node:url'
import { pageModule } from './page-code.mjs'
import { round } from './core.mjs'
import { cut, loudnessIn, picture, spread } from './sound.mjs'
import { inTicks, partsOf, plain, read, report, staleNumbers } from './words.mjs'

const GROUPS = ['While someone sings', 'After a line']
const FIELDS = ['Exactly', 'Close enough', 'Word', 'Tip', 'Turns', 'Stays quiet', 'In the code']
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
    exactly: plain(said.Exactly ?? ''),
    close: plain(said['Close enough'] ?? ''),
    word: inTicks(said.Word ?? ''),
    tip: inTicks(said.Tip ?? '')[0] ?? null,
    turns: plain(said.Turns ?? ''),
    quiet: said['Stays quiet'] ? plain(said['Stays quiet']) : null,
    keys: inTicks(said['In the code'] ?? ''),
    missing: FIELDS.filter((field) => !said[field] && !['Word', 'Tip', 'Stays quiet'].includes(field)),
    strange: Object.keys(said).filter((field) => !FIELDS.includes(field)),
  }
}

const readWords = () => {
  const page = read('tests/contracts/ears.txt')
  return GROUPS.flatMap((group) => partsOf(page, group).map((part) => reading(part, group)))
}

/* ---------- what the code says ---------- */
/** The rows of a report: core's own list, and the two readings that have a place of their own in it. */
function rowsInCore() {
  const [, list] = /pub const SCALARS: \[&str; \d+\] = \[([^\]]+)\]/.exec(read('crates/core/src/features.rs'))
  return [...[...list.matchAll(/"(\w+)"/g)].map(([, key]) => key), 'tone', 'delay']
}

/** The rows behind the numbers of readings that are off: over the open song by the page, and in the list of songs by the server. */
function countedRows() {
  const [, listed] = /fn off_in\(rep: &Report\) -> usize \{([\s\S]+?)\n\}/.exec(read('crates/cli/src/serve.rs'))
  const shown = read('ui/src/readings.ts').matchAll(/(?:plain|moments)\(r, '[^']+', '(\w+)'|key: '(\w+)'/g)
  const keys = { page: [...shown].map(([, alone, one]) => alone ?? one), list: [...listed.matchAll(/"(\w+)"/g)].map(([, key]) => key) }
  const without = (all, others) => all.filter((key) => !others.includes(key))
  return [
    ...without(keys.page, keys.list).map((key) => `the page counts ${key}, and the list of songs doesn't (off_in)`),
    ...without(keys.list, keys.page).map((key) => `the list of songs counts ${key} (off_in), and the page doesn't`),
  ]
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

/** Every word the blocks say when only this reading is off, and the tips that come with it. */
function saidFor({ judge, tips }, key) {
  const reports = offBy(key)
  const verdicts = reports.flatMap((one) => UNITS.map((unit) => judge(one, unit)))
  return {
    words: new Set(verdicts.filter(({ status }) => status === 'fix').map(({ word }) => word)),
    tips: reports.flatMap((one) => Object.values(tips(one)).flat()),
  }
}

/* ---------- numbers that the words repeat ---------- */
const [COMPARE, FEATURES, SPACE, SECTIONS, RECIPE, PARTS, TONE] = ['compare', 'features', 'space', 'sections', 'recipe', 'parts', 'tone'].map(
  (name) => `crates/core/src/${name}.rs`,
)
const re = String.raw
/** What ears.txt says with a number of core's in it, for `staleNumbers`. */
const REPEATED = [
  ['more than # dB under where it should be', COMPARE, 'const MISSING: f64 = #'],
  ['no line # dB or more off', COMPARE, 'const RIDE_MIN: f64 = #'],
  ['no part # dB or more off', COMPARE, 'const SECTION_MIN: f64 = #'],
  ['the two numbers within # dB', COMPARE, '"spread" => #'],
  ["the #th percentile of the lines' levels minus the #th", COMPARE, re`percentile\(offs, #\) - percentile\(offs, #\)`],
  ['the #th percentile minus the #th of loudness', FEATURES, re`percentile\(&kept, #\) - percentile\(&kept, #\)`],
  ['more than # dB under the middle of their line', FEATURES, re`let cut = median\(seg\) - #;\s+let kept`],
  ['at # times the higher of the two middle pitches', TONE, re`if pitched \{ # \* pymax`],
  ['only goes # of the way', TONE, 'pub const SHARE: f64 = #'],
  ['count for more than # dB, fits up to', TONE, 'const MOST: f64 = #'],
  ['the highs are # dB or more off, which is a lot', TONE, 'pub const VOICES: f64 = #'],
  ['If your vocal was # dB or more off', TONE, 'pub const VOICES: f64 = #'],
  ['no band under # dB', COMPARE, re`const WORTH: \[f64; 2\] = \[#, `],
  ['less than # dB closer', COMPARE, re`const WORTH: \[f64; 2\] = \[[\d.]+, #\]`],
  ['A high cut needs # bands in a row', COMPARE, 'pub const BANDS: usize = #'],
  ['are # dB or more under yours', COMPARE, 'pub const UNDER: f64 = #'],
  ['within # semitones of each other', COMPARE, 'pub const SEMITONES: f64 = #'],
  ['a band where the music left over is within # dB', COMPARE, re`p\.band_snr\[b\] - left\[b\] >= #`],
  ['voice minus music from #k to', FEATURES, re`let presence = per_frame\(&band_range\(#,`],
  ['at the #th percentile of sung moments', FEATURES, re`percentile\(&presence, #\)`],
  ['voice minus music from #k to', FEATURES, re`let sib = per_frame\(&band_range\(#,`],
  ['at the #th percentile of sung moments', FEATURES, re`percentile\(&sib, #\)`],
  ['at least # s of rest after them', SPACE, 'const GAP: f64 = #'],
  [
    "from # to # s after a line, over the line's own",
    SPACE,
    re`end \+ frames\(#\), [\s\S]*?w0 as isize, \(end \+ frames\(#\)\)`,
  ],
  // Each with the words around it, so that no reading can have the limit of another.
  ['is within # dB of the music left over, or the noise in your recording', COMPARE, 'const REVERB_ROOM: f64 = #'],
  ["hide the fall, and when the original's reverb is within # dB", COMPARE, 'const DECAY_ROOM: f64 = #'],
  ['is within # dB of the music left over. And about the lows', COMPARE, 'const TAIL_ROOM: f64 = #'],
  ['is within # dB of the music left over, or its sides', COMPARE, 'const DECAY_ROOM: f64 = #'],
  ['or its sides by themselves within # dB', COMPARE, 'const REVERB_ROOM: f64 = #'],
  ['is within # dB of the music left over, which could hide one', COMPARE, 'const TAIL_ROOM: f64 = #'],
  ['from # s after a line to # s at most', SPACE, re`end \+ frames\(#\), [\s\S]*?nxt\.min\(end \+ frames\(#\)\)`],
  ['needs # s and # dB of fall', SPACE, re`\(n as f64\) < # \* FPS \|\| env_db\[0\] - env_db\[n - 1\] < #`],
  ['from # to # s after a line', SPACE, re`end \+ frames\(#\), end \+ frames\(#\)`, 2],
  ['the highs (#k to #k kHz) and the lows (# to # Hz)', SPACE, re`part\(#, #\) - mids,\s+part\(#, #\) - mids`],
  ['the middle (#k to #k kHz)', SPACE, re`let mids = part\(#, #\)`],
  ['`width` sets it, from # to # s', RECIPE, re`const USUAL[^}]+decay: #[\s\S]*?const LONGEST_GUESS: f64 = #`],
  ['it stays at # s', RECIPE, re`const USUAL[^}]+decay: #`],
  ['that stays at #p %', RECIPE, re`const USUAL[^}]+width: #`],
  ['they stay at #k kHz and # Hz', RECIPE, re`const USUAL[^}]+high_cut: #,\s+low_cut: #`],
  ['from #m ms to # s', SPACE, re`frames\(#\)\.\.frames\(#\)`],
  ['from # times that distance before the end of the line to # times after it', SPACE, re`const ROW: \[f64; 2\] = \[-#, #\]`],
  ['the match is # or more', SPACE, 'const ECHO_CORR: f64 = #'],
  ['a match of # or more', SPACE, 'const ECHO_SHARED: f64 = #'],
  ["within #p % of the original's", COMPARE, 'const DELAY_TIME_TOL: f64 = #'],
  ['and #m ms are added', SPACE, 'const ECHO_EARLY: f64 = #'],
  ['may come to # of', SPACE, 'const ECHO_SHORTER: f64 = #'],
  ['#p % in time', COMPARE, 'const DELAY_TIME_TOL: f64 = #'],
  ['# dB in amount', COMPARE, 'const DELAY_LEVEL_TOL: f64 = #'],
  ['# dB in feedback', COMPARE, 'const DELAY_FEEDBACK_TOL: f64 = #'],
  ['but by # dB at most', RECIPE, 'const ECHO_ROOM: f64 = #'],
  ['over at least # rests', SPACE, 'const ECHO_RESTS: usize = #'],
  ['fewer than # lines have a clean rest', SPACE, 'const ECHO_RESTS: usize = #'],
  ['# rests are enough', SPACE, 'const FEW_RESTS: usize = #'],
  ['they are # dB narrower than the voice', SPACE, 'const ECHO_NARROWER: f64 = #'],
  ['the repeats fall by less than # dB each', COMPARE, 'const ECHO_FALL: f64 = #'],
  ['or they fall by less than # dB each', COMPARE, 'const MUSIC_FALL: f64 = #'],
  ['off by # times what is close enough', PARTS, 'const CLEARLY: f64 = #'],
  ['or by # dB over the lows, the middle or the highs of its tone', TONE, 'pub const VOICES: f64 = #'],
  ['Cuts are picked at least # s apart', SECTIONS, 'const MIN_SECTION: f64 = #'],
]
/* ---------- do they agree? ---------- */
const same = (a, b) => a.length === b.length && a.every((one) => b.includes(one))

function gapsIn(one, { verdict, rows, roomOf }) {
  const { name, unread, missing, strange, keys, word, tip, close } = one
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
    ...(same(word, words)
      ? []
      : [`says the block's word is ${word.join(', ') || 'nothing'}, and it reads ${words.join(', ') || 'nothing'}`]),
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
    ...code.rows.filter((key) => !told.includes(key)).map((key) => `core reads ${key}, and ears.txt doesn't say so`),
    ...countedRows(),
    ...staleNumbers('tests/contracts/ears.txt', REPEATED),
    // The page has this one for itself, for a tone that was turned too far by hand.
    ...staleNumbers('ui/src/kinds/eq.ts', [['const VOICES = #\n', TONE, 'pub const VOICES: f64 = #']]),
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
  const inTail = (name) => bands(numbers(space, String.raw`${name}part\(${number}, ${number}\)`))
  const [start, end] = numbers(space, String.raw`\(end \+ frames\(${number}\), end \+ frames\(${number}\)\)`)
  const [early] = numbers(space, String.raw`let ring = mean_at\(&v\.k, w0 as isize, \(end \+ frames\(${number}\)\)`)
  const [gap] = numbers(space, String.raw`const GAP: f64 = ${number}`)
  const [last] = numbers(space, String.raw`let stop = nxt\.min\(end \+ frames\(${number}\)\)`)
  const [highs, lows] = [...read(space).matchAll(/part\(([\d.]+), ([\d.]+)\) - mids/g)].map(([, a, b]) =>
    bands([Number(a), Number(b)]),
  )
  return {
    presence: range('presence'),
    esses: range('sib'),
    /** How long a rest has to be to count. */
    gap,
    tail: [start, end],
    early: [start, early],
    fall: [start, last],
    middle: inTail('let mids = '),
    highs,
    lows,
  }
}

/** Each line in frames: its start, its end, where the voice lets go, and the next line's start. */
const restsAfter = ({ spans, seconds }) =>
  spans.map(([start, end, held], i) => [start, end, held, spans[i + 1]?.[0] ?? seconds * FRAMES])

/** The line with the longest rest after it, in seconds: its start, its end, where the voice lets go, and the next. */
function pickLine(song) {
  const all = restsAfter(song)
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

/**
 * The moments that count for presence and for esses, over the whole song as in core's `measure`: the tenth where the music
 * buries the voice most, and the hundredth where its esses stand out most. Only the ones in the window, in its seconds.
 */
function momentsIn(voice, curve, { music, looks, spans, window: [from, to] }) {
  const bands = [looks.presence, looks.esses]
  const isInside = new Uint8Array(curve.length)
  for (const [start, end] of spans) isInside.fill(1, start, end)
  const smoothed = smooth(curve)
  const least = percentile(
    smoothed.filter((_, i) => isInside[i]),
    0.95,
  )
  const mine = loudnessIn(bands, voice)
  const over = mine.map((band, b) =>
    Array.from(band, (db, i) => (isInside[i] && smoothed[i] > least - 20 ? db - music[b][i] : null)),
  )
  const [buried, sharp] = [0.1, 0.99].map((share, b) =>
    percentile(
      over[b].filter((value) => value !== null),
      share,
    ),
  )
  const near = (list, passes) =>
    runs(list, (value, i) => value !== null && i >= from * FRAMES && i < to * FRAMES && passes(value)).map((run) =>
      run.map((frame) => round(frame / FRAMES - from, 2)),
    )
  return { presence: near(over[0], (value) => value <= buried), esses: near(over[1], (value) => value >= sharp) }
}

/** What meek says about a report when it looks at one reading only: a block's word, or else core's advice. */
function saysAbout({ judge }, { name, keys, word }, { report }) {
  const only = (rows) => rows.filter(({ key }) => keys.includes(key))
  const [dynamics, space] = [only(report.dynamics), only(report.space)]
  const unsure = [...dynamics, ...space].find(({ status }) => status === 'unknown')
  if (unsure) return { word: null, advice: unsure.advice, unsure: true }
  const alone = { ...FINE, dynamics, space }
  if (name === 'swing') Object.assign(alone, { rides: report.rides, sections: report.sections })
  if (name === 'tone') alone.tone = report.tone
  if (name === 'delay') alone.delay = report.delay
  const all = UNITS.map((unit) => judge(alone, unit))
  const off = all.find(({ status }) => status === 'fix')
  // An EQ that is as far as meek goes has a word for that, and says what is left.
  const left = all.find((one) => one.word !== 'Match')
  if (word.length) return { word: (off ?? left)?.word ?? 'Match', advice: null }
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
  if (wrong.length) throw new Error(`ears.txt and the code disagree:\n${wrong.join('\n')}`)
  const { sounds, start, steps, clip } = song
  const last = steps.at(-1)
  const looks = whereCoreLooks()
  const line = pickLine(song)
  const from = line.start - BEFORE
  const window = [from, from + SHOWN]
  const here = Object.fromEntries(Object.entries(line).map(([name, at]) => [name, at - from]))
  const near = (sound) => cut(sound, ...window)
  const voices = { original: near(sounds.voice), you: near(sounds.vocal), set: near(sounds.set) }

  const inFrames = (curve) => smooth(curve.subarray(Math.round(from * FRAMES), Math.round((from + SHOWN) * FRAMES)))
  const loud = { original: inFrames(song.rig.original), you: inFrames(start.loud), set: inFrames(last.loud) }
  const whole = {
    original: [sounds.voice, song.rig.original],
    you: [sounds.vocal, start.loud],
    set: [sounds.set, last.loud],
  }
  const about = { looks, spans: song.spans, window, music: loudnessIn([looks.presence, looks.esses], sounds.music) }
  const shares = each((voice) => momentsIn(...whole[voice], about))
  const steady = each((voice) => {
    const moments = loud[voice].slice(Math.round(here.start * FRAMES), Math.round(here.held * FRAMES))
    const heard = moments.filter((db) => db > percentile(moments, 0.5) - 15)
    return [percentile(heard, 0.1), percentile(heard, 0.9)]
  })
  const { report } = start
  /** How much louder than the original yours is, with the suggested EQ counted in. */
  const louder = ({ dynamics }) => dynamics.find(({ key }) => key === 'level').diff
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
      you: round(yours + louder(report), 1),
      set: round(last.report.phrases[i].yours + louder(last.report), 1),
    })),
    parts: song.sections.map(([, , name]) => name.toLowerCase()),
    rests: restsAfter(song).filter(([, , held, next]) => next - held >= looks.gap * FRAMES).length,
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
    `the readings fit: ${readings.length} of them, with ${readings.flatMap(({ word }) => word).length} words for the blocks, and ${REPEATED.length} numbers`,
  )
}
