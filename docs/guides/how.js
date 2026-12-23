/* How meek works: the demo song, taken apart. Every number and picture comes from song.mjs. */
const { parts, song, steps: SET, start, measured } = SONG

/* ---------- 1: take the music away ---------- */
const digits = (dots) => Uint8Array.from(dots, (digit) => parseInt(digit, 16))

/** Sound over time, low notes at the bottom. */
function paintSound(screen, sound, color) {
  sound.levels ??= digits(sound.dots)
  for (let y = 0; y < screen.h; y++) {
    const row = Math.floor((y / screen.h) * sound.rows) * sound.columns
    for (let x = 0; x < screen.w; x++) {
      const level = sound.levels[row + Math.floor((x / screen.w) * sound.columns)] / 15
      if (level > 0.14) screen.tone(x, y, level ** 1.5 * 1.1, color)
    }
  }
}

function soundCard(name, label, color) {
  const button = el('button', {
    type: 'button',
    'aria-label': `play ${label}`,
    onclick: () => (playing('apart') === name ? hush() : hear('apart', name)),
  })
  const word = span('is-dim')
  button.append(word, span(`is-${color === 'orig' ? 'original' : color}`, label))
  onSound(() => {
    const on = playing('apart') === name
    press(button, on)
    word.textContent = on ? 'stop' : 'play'
  })
  const canvas = picture(
    `${label}: ${SONG.partsSeconds} seconds, from low notes to high`,
    (screen) => {
      paintSound(screen, parts[name.replace('apart-', '')], color)
      const at = place('apart')
      if (at !== null) screen.box(Math.round(at * screen.w), 0, 1, screen.h, 'ink')
    },
    { shows: 'apart' },
  )
  return el('figure', { class: 'card' }, canvas, button)
}

const takeAway = () =>
  step(
    1,
    'Take the music away',
    div(
      'sum',
      soundCard('apart-original', 'the original song', 'ink'),
      span('', '−'),
      soundCard('apart-music', 'its off-vocal', 'dim'),
      span('', '='),
      soundCard('apart-voice', 'the singer', 'orig'),
    ),
    facts(
      ['lines up', 'to the sample. The two files may start up to 20 s apart.'],
      [
        'takes out',
        'each frequency at its own level, and follows the master’s limiter, which turns the music down while someone sings.',
      ],
      [
        'left over',
        `${SONG.leftover} dB of music here, because this song is a short loop. A real one from lossless files leaves about -40 dB. meek says nothing about a reverb it can’t hear over that.`,
      ],
      [
        'so',
        'use lossless files from the same release. If you have the singer’s own track, drop that too: the steps below use it.',
      ],
    ),
  )

/* ---------- 2: find the lines ---------- */
const LOUDEST = Math.max(...song.original)
const height = (level) => clamp((level - LOUDEST + 46) / 46, 0, 1)

/** The whole song: the original up, yours down, and a mark over each line. */
function paintLines(screen) {
  const middle = Math.round(screen.h / 2)
  const at = (seconds) => Math.round((seconds / song.seconds) * screen.w)
  for (const [from] of song.sections) if (from) screen.dots(at(from), 'line', 2)
  screen.row(middle, 'line', 2)
  for (let x = 0; x < screen.w; x++) {
    const i = Math.floor((x / screen.w) * song.original.length)
    const up = height(song.original[i]) * (middle - 6)
    const down = height(song.yours[i]) * (screen.h - middle - 3)
    for (let y = 0; y < up; y++) screen.tone(x, middle - 1 - y, 1 - 0.75 * (y / up), 'orig')
    for (let y = 0; y < down; y++) screen.tone(x, middle + 1 + y, 1 - 0.75 * (y / down), 'you')
  }
  // One dot short, so that two lines never look like one.
  for (const [from, to] of song.lines) screen.box(at(from), 0, at(to) - at(from) - 1, 2, 'ink')
}

const findLines = () =>
  step(
    2,
    `Find every line that is sung: ${song.lines.length} here`,
    div(
      'lines',
      div(
        'lines__parts',
        song.sections.map(([from, to, name]) => el('span', { style: `flex: ${to - from} 1 0` }, name)),
      ),
      picture('The whole song: the original’s voice upwards, yours downwards, and a mark over each line', paintLines),
    ),
    note(
      span('is-original', 'the original'),
      ' up, ',
      span('is-you', 'you'),
      ' down. From here on meek listens only while someone sings, and in the rests right after, where a reverb can be heard alone.',
    ),
  )

/* ---------- 3: set one unit at a time ---------- */
const UNITS = { delay: 'delay', room: 'reverb', eq: 'EQ', comp: 'compressor', level: 'level' }
/** A reading this many notches off reaches the end of its bar. */
const NOTCHES = 5

/** Every state your vocal goes through: as it came, after each unit, and as a real render. */
const states = [
  { title: 'your vocal', text: 'as it came', readings: start },
  ...SET.map((set) => ({ ...set, title: UNITS[set.unit], text: set.said })),
  { title: 'render', text: `line ${SET.length} as real sound, measured like any file`, readings: measured },
]
const LAST = states.length - 1

const right = (state) => state.readings.filter((reading) => reading.ok).map((reading) => reading.name)
/** What a unit put right, and what it put out again. */
function changes(i) {
  const [before, now] = [right(states[i - 1]), right(states[i])]
  const fixes = now.filter((name) => !before.includes(name))
  const upsets = before.filter((name) => !now.includes(name))
  return [
    fixes.length > 0 && `fixes ${fixes.join(', ')}`,
    fixes.length > 0 && upsets.length > 0 && ', ',
    upsets.length > 0 && span('is-you', `upsets ${upsets.join(', ')}`),
  ]
}

/** The unit as the style guide draws it, at the size of a stamp. */
function stamp({ unit, settings, curve, taken }) {
  const { room, delay, level } = settings
  const blocks = {
    eq: () => ({ type: 'eq', curve }),
    comp: () => ({ type: 'comp' }),
    room: () => ({ type: 'verb', v: { pre: 20, send: room.send, decay: room.decay, size: 60 } }),
    delay: () => ({
      type: 'echo',
      v: { send: delay.level, time: delay.ms, feedback: 100 * 10 ** (delay.feedback / 20) },
    }),
    level: () => ({ type: 'out', v: { level } }),
  }
  const used = unit === 'level' || (settings[unit] && settings[unit].length !== 0)
  return picture(
    null,
    (screen) => used && paintStamp(screen, { ...blocks[unit](), on: true }, { gr: taken.map((db) => -db) }),
  )
}

function readingRow(i) {
  const { name, unit, original } = start[i]
  const text = (value) => (value === null ? 'none' : value.toFixed(unit === 'dB' ? 1 : 0))
  const [value, bar, spoken] = [span('mk-c-you'), el('span'), aloud()]
  const seen = [
    span('mk-c-label', name),
    value,
    span('mk-lean', bar),
    span('mk-c-original', text(original)),
    span('mk-c-unit', unit),
  ]
  seen.forEach((cell) => cell.setAttribute('aria-hidden', 'true'))
  const row = el('li', { class: 'mk-reading' }, spoken, seen)
  function show({ yours, off, ok }) {
    row.classList.toggle('is-ok', ok)
    value.textContent = text(yours)
    spoken.textContent = `${name}: yours ${text(yours)}, the original ${text(original)} ${unit}, ${ok ? 'close enough' : 'off'}`
    const lean = 50 * (off === null ? -1 : clamp(off / NOTCHES, -1, 1))
    bar.style.left = `${50 + Math.min(0, lean)}%`
    bar.style.width = `max(2px, ${Math.abs(lean)}%)`
  }
  return { row, show }
}

function matching() {
  let at = LAST - 1
  let running = null
  const rows = start.map((_, i) => readingRow(i))
  const count = span('mk-meter__number')
  const bar = el('span')
  const meter = div('mk-meter', el('div', { class: 'mk-meter__bar', 'aria-hidden': 'true' }, bar), count)

  const clip = () => `heard-${Math.min(at, LAST - 1)}`
  const isYou = () => playing('heard')?.startsWith('heard-') && playing('heard') !== 'heard-original'

  const lines = states.map((state, i) =>
    el(
      'button',
      { type: 'button', class: 'line', onclick: () => (halt(), show(i)) },
      span('line__number', i === 0 || i === LAST ? '' : String(i)),
      state.unit ? stamp(state) : span(''),
      span('line__unit', state.title),
      span('line__text', state.text),
      span('line__did', i === LAST ? `within ${SONG.apart.toFixed(1)} dB of what meek expected` : i > 0 && changes(i)),
    ),
  )
  lines[SET.length / 2 + 1].classList.add('line--again')

  function show(i) {
    at = i
    lines.forEach((line, k) => press(line, k === i))
    rows.forEach((row, k) => row.show(states[i].readings[k]))
    const [good, all] = [right(states[i]).length, rows.length]
    count.textContent = `${good} of ${all}`
    bar.style.width = `${(100 * good) / all}%`
    meter.classList.toggle('is-done', good === all)
    if (isYou()) void hear('heard', clip(), { again: true })
  }

  const run = el(
    'button',
    { type: 'button', class: 'mk-button mk-button--main', onclick: () => (running ? halt() : match()) },
    'match',
  )
  function halt() {
    clearInterval(running)
    running = null
    run.textContent = 'match'
  }
  /** Goes through the lines the way meek does, slowly enough to follow. */
  function match() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return show(LAST - 1)
    show(0)
    run.textContent = 'stop'
    running = setInterval(() => {
      show(at + 1)
      if (at === LAST - 1) halt()
    }, 1100)
  }

  const toggle = (on, name) => () => (on() ? hush() : void hear('heard', name(), { again: true }))
  const original = el(
    'button',
    {
      type: 'button',
      onclick: toggle(
        () => playing('heard') === 'heard-original',
        () => 'heard-original',
      ),
    },
    'original',
  )
  const you = el('button', { type: 'button', onclick: toggle(isYou, clip) }, 'you')
  onSound(() => {
    press(original, playing('heard') === 'heard-original')
    press(you, isYou())
  })

  const made = Object.entries(SONG.mixedWith).map(([unit, said]) => [UNITS[unit], span('is-original', said)])
  const body = div(
    'matching',
    div('matching__bar', run, div('mk-words', span('mk-words__label', 'hear'), original, you), meter),
    pane('match', div('log', lines)),
    div(
      'matching__side',
      pane(
        'against the original',
        el(
          'ul',
          { class: 'against' },
          rows.map(({ row }) => row),
        ),
      ),
      pane('the original’s own mix', facts(...made)),
    ),
  )
  show(at)
  return body
}

const setUnits = () =>
  step(
    3,
    'Set one unit at a time, twice over',
    matching(),
    facts(
      ['one notch', 'on a bar is close enough. Press a line to see and hear your vocal at that point.'],
      ['space first', 'Echoes and reverb fill the gaps between words. Otherwise the compressor would be asked to.'],
      ['twice', 'because each unit moves the others’ readings: see what the first five upset.'],
      [
        'no rendering',
        'meek knows what each setting does to its readings, so it can follow a knob while you turn it. Only the last line’s readings come from real sound.',
      ],
      [
        'other knobs',
        'meek never sees how the original was mixed. It gets the readings right, and another singer may need another threshold and level for that.',
      ],
      [
        'not shown',
        'the tone, how loud the delay is, and how bright and how wide the reverb is. meek reads those too. How long the reverb lasts can’t be read here, because the echoes hide it.',
      ],
    ),
    note('Turn the same knobs yourself in ', el('a', { href: '../' }, 'the demo'), '.'),
  )

const how = () =>
  guide(
    { id: 'how', name: 'How meek works', jp: '仕組み', asks: 'Where do the numbers come from?' },
    takeAway(),
    findLines(),
    setUnits(),
  )
