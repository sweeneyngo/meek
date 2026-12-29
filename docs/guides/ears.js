/* What meek hears: every reading on one line of the demo song. The words are ears.txt's, the rest comes from ears.mjs. */
const { readings: READINGS, line: LINE, seconds: SHOWN } = EARS
const COLOR = { original: 'orig', you: 'you', set: 'you' }
/** What meek's EQ does in the end. */
const LAST_EQ = SONG.steps.at(-1).curve
const linesOf = (you) => EARS.lines.map((one) => ({ original: one.original, yours: one[you] }))

/* ---------- what you hear of each reading ---------- */
const inHz = (hz) => (hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`)
const bandSaid = ([low, high]) => (high > 16000 ? `${inHz(low)} and up` : `${inHz(low)} to ${inHz(high)}`)
const REST = 'the voice alone, with everything but the lit part turned down'
/**
 * With the music or without, only some of the frequencies, only the sides, and the lit part louder than the rest. `up` is
 * how many dB louder all of that is than it was, because a reverb by itself is quiet.
 */
const SOLO = {
  level: { said: 'the voice with the music', music: true },
  swing: { said: 'the voice with the music', music: true },
  evenness: { said: 'the voice alone' },
  tone: { said: `the voice alone, ${bandSaid(EARS.bands.tone)}`, band: EARS.bands.tone },
  presence: {
    said: `the voice with the music, ${bandSaid(EARS.bands.presence)}`,
    music: true,
    band: EARS.bands.presence,
  },
  esses: { said: `the voice with the music, ${bandSaid(EARS.bands.esses)}`, music: true, band: EARS.bands.esses },
  width: { said: 'only the sides of the voice', sides: true, up: 6 },
  reverb: { said: REST, lit: true, up: 6 },
  decay: { said: REST, lit: true, up: 12 },
  'reverb tone': {
    said: 'the voice alone, with everything before and after the lit part turned down',
    lit: true,
    up: 9,
  },
  'reverb width': {
    said: 'only the sides, with everything but the lit part turned down',
    sides: true,
    lit: true,
    up: 30,
  },
  delay: { said: REST, lit: true },
}

/** One value for every moment of a clip: 1 in the lit part, and little outside it. */
function openIn(boxes, seconds) {
  const rate = 8000
  const buffer = new AudioBuffer({ length: Math.ceil(seconds * rate), sampleRate: rate })
  const open = buffer.getChannelData(0)
  let now = 0.1
  open.forEach((_, i) => {
    const lit = boxes.some(([from, to]) => i / rate >= from && i / rate < to)
    now += ((lit ? 1 : 0.1) - now) * 0.03
    open[i] = now
  })
  return buffer
}

/** Puts only what a reading listens to between the clips and your ears. */
const solo =
  ({ band, sides, lit, up = 0 }, boxes) =>
  (sum, play) => {
    let last = sum
    const then = (node) => {
      last.connect(node)
      last = node
    }
    for (const [type, frequency] of band
      ? [
          ['highpass', band[0]],
          ['lowpass', band[1]],
        ]
      : []) {
      then(new BiquadFilterNode(context, { type, frequency }))
      then(new BiquadFilterNode(context, { type, frequency }))
    }
    if (sides) {
      const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 })
      const [turned, side] = [new GainNode(context, { gain: -1 }), new GainNode(context, { gain: 0.5 })]
      last.connect(split)
      split.connect(side, 0)
      split.connect(turned, 1)
      turned.connect(side)
      last = side
    }
    if (lit) {
      then(new GainNode(context, { gain: 0 }))
      play(openIn(boxes, SHOWN), last.gain)
    }
    if (up) then(new GainNode(context, { gain: 10 ** (up / 20) }))
    return last
  }

/* ---------- pictures of a voice ---------- */
const xAt = (screen, seconds) => Math.round((seconds / SHOWN) * screen.w)
const [LOWEST, HIGHEST] = [110, 13000]
const yAt = (screen, hz) => Math.round((1 - Math.log(hz / LOWEST) / Math.log(HIGHEST / LOWEST)) * screen.h)

/** Loudness over the picture, each voice against its own loudest moment. */
function loudnessOf(screen, voice) {
  const loud = EARS.loud[voice]
  const top = Math.max(...loud) + 3
  const y = (db) => ((top - db) / 48) * screen.h
  const at = (x) => loud[Math.min(loud.length - 1, Math.floor((x / screen.w) * loud.length))]
  return { y, at }
}

/** The loudness inside the lit part, and between which two levels most of it is. */
function paintEvenness(screen, voice, [from, to]) {
  const { y, at } = loudnessOf(screen, voice)
  screen.line(
    Array.from({ length: screen.w }, (_, x) => (x > from && x < to ? y(at(x)) : null)),
    'ink',
    2,
  )
  for (const level of EARS.steady[voice]) {
    for (let x = from; x < to + 12; x += 2) screen.dot(x, y(level), 'ink')
  }
  const [low, high] = EARS.steady[voice].map(y)
  screen.box(to + 12, high, 2, low - high + 1, 'ink')
}

/** The loudness of the rest, and the straight line that core puts through it, unless repeats stick out of it. */
function paintFall(screen, voice, [from, to]) {
  const { y, at } = loudnessOf(screen, voice)
  screen.line(
    Array.from({ length: screen.w }, (_, x) => (x > from && x < to ? y(at(x)) : null)),
    'ink',
    1,
  )
  const seconds = READINGS.find(({ name }) => name === 'decay').numbers[0][voice]
  if (seconds === null || hasRepeats(voice)) return
  const start = at(from + 2)
  for (let x = from; x < to; x += 1) {
    const after = ((x - from) / screen.w) * SHOWN
    if (x % 6 < 4) screen.box(x, y(start - (60 / seconds) * after), 1, 2, COLOR[voice])
  }
}

/** A box in seconds and Hz as dots, never so narrow that the line of the sound hides it. Without Hz it has full height. */
const inDots = (screen, [from, to, low, high]) => [
  xAt(screen, from),
  high ? Math.max(0, yAt(screen, high)) : 0,
  Math.max(xAt(screen, from) + 2, xAt(screen, to)),
  low ? Math.min(screen.h, yAt(screen, low)) : screen.h,
]
const isIn = (boxes, x, y) =>
  boxes.some(([left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom)

/** The moments a reading picks out of its band: too short for a frame of their own, so the band has one. */
function paintMoments(screen, voice, name) {
  const [low, high] = EARS.bands[name]
  const band = inDots(screen, [LINE.start, LINE.end, low, high])
  paintSound(screen, EARS.pictures[voice], (x, y) => (isIn([band], x, y) ? 'dim' : 'line'))
  for (const [left, top, right, bottom] of EARS.lit[name][voice].map((moment) => inDots(screen, moment))) {
    screen.box(left, top, right - left, bottom - top, COLOR[voice])
    screen.box(left, top - 4, right - left, 3, 'ink')
  }
  paintFrame(screen, band, 'ink')
}

function paintVoice(screen, voice, name) {
  if (name === 'presence' || name === 'esses') paintMoments(screen, voice, name)
  else {
    const boxes = EARS.lit[name][voice].map((box) => inDots(screen, box))
    const [[left, , right]] = boxes
    paintSound(screen, EARS.pictures[voice], (x, y) => (isIn(boxes, x, y) ? COLOR[voice] : 'line'))
    if (name === 'evenness') paintEvenness(screen, voice, [left, right])
    if (name === 'decay') paintFall(screen, voice, [left, right])
    boxes.forEach((box) => paintFrame(screen, box, 'ink'))
  }
  paintPlace(screen, 'ears')
}

/** Left, middle and right as a fan. A voice in the centre is a line up the middle, and no reverb is nothing at all. */
function paintFan(screen, voice, reading) {
  const { columns, rows, dots } = EARS.stereo[reading.name][voice]
  const wide = Math.min(screen.w, Math.round((screen.h * columns) / rows))
  const left = Math.round((screen.w - wide) / 2)
  for (let y = 0; y < screen.h; y += 2) {
    const out = ((screen.h - y) / screen.h) * (wide / 2)
    for (const x of [-out, 0, out]) screen.dot(left + wide / 2 + x, y, 'line')
  }
  if (reading.name === 'reverb width' && isMissing(reading, voice)) return
  for (let y = 0; y < screen.h; y++) {
    for (let x = 0; x < wide; x++) {
      const dot = dots[Math.floor((y / screen.h) * rows) * columns + Math.floor((x / wide) * columns)]
      screen.tone(left + x, y, (parseInt(dot, 16) / 15) ** 1.4, COLOR[voice])
    }
  }
}

/* ---------- numbers and words ---------- */
/** Repeats hide how a reverb falls, so its decay can't be told. */
const hasRepeats = (voice) => EARS.delay[voice] !== null
/** Whether a voice has nothing of what a reading is about, such as a reverb. */
const isMissing = ({ numbers }, voice) => numbers.length > 0 && numbers.every((one) => one[voice] === null)
const PARTS_SAID = { tail_highs: 'highs ', tail_lows: 'lows ' }
function amountOf({ name, numbers }, voice) {
  if (name === 'tone') return voice === 'original' ? '' : `${EARS.tone.apart[voice].toFixed(1)} dB apart`
  if (name === 'delay') {
    const echo = EARS.delay[voice]
    return echo ? `${echo.ms} ms at ${echo.level.toFixed(1)} dB, ${echo.feedback.toFixed(1)} dB a repeat` : 'none'
  }
  if (isMissing({ numbers }, voice)) return 'none'
  if (name === 'decay' && hasRepeats(voice)) return 'can’t tell'
  return numbers
    .map((one) => (PARTS_SAID[one.key] ?? '') + (one[voice] === null ? 'none' : `${one[voice].toFixed(1)} ${one.unit}`))
    .join(', ')
}

/** What is lit, where the picture alone doesn't say so. */
const LIT = {
  presence: 'this line’s part of the tenth of all sung moments where the music buries the voice most',
  esses: 'this line’s part of the hundredth of all sung moments where the esses stand out most from the music',
  'reverb tone': 'the highs, the middle and the lows of the rest',
  delay: 'the end of the line, and its first two repeats',
}
const VIEWS = { level: 'levels', swing: 'levels', tone: 'balance', width: 'fan', 'reverb width': 'fan' }
const RULERS = {
  voice: [
    [LINE.start / SHOWN, 'a sung line'],
    [LINE.held / SHOWN, 'the rest'],
  ],
  fan: [[0.5, 'middle']],
}

/* ---------- the guide ---------- */
const ears = () => {
  let now = READINGS.find(({ name }) => name === 'reverb')
  let you = 'you'
  const view = () => VIEWS[now.name] ?? 'voice'

  /** One voice with its number, or both in one picture. */
  function card(whose, paint, label) {
    const amount = span('card__amount')
    const canvas = picture(label, (screen) => paint(screen), { shows: 'ears' })
    const ruler = div('ruler')
    const made = el('figure', { class: 'card' }, div('card__top', whose, amount), canvas, ruler)
    return { made, canvas, ruler, amount }
  }
  const single = (voice) => (screen) => {
    const which = voice === 'original' ? voice : you
    if (view() === 'fan') paintFan(screen, which, now)
    if (view() === 'voice') paintVoice(screen, which, now.name)
  }
  const theirs = card(span('is-original', 'original'), single('original'), 'The original’s voice')
  const mine = card(span('is-you', 'you'), single('you'), 'Your voice')
  const line = span('is-ink')
  const both = card(
    span('', span('is-original', 'original'), ' and ', span('is-you', 'you'), line),
    (screen) => {
      if (view() === 'levels') paintLevels(screen, now.name, linesOf(you))
      if (view() === 'balance') paintBalance(screen, { yours: EARS.tone[you], eq: you === 'you' && LAST_EQ })
    },
    'Both voices',
  )

  /* what you hear: either voice, through the same filter */
  const isOn = (voice) => playing('ears') === `ears-${voice}`
  function listen(voice) {
    const how = SOLO[now.name]
    const clip = `ears-${voice}`
    void hear('ears', clip, {
      again: true,
      clips: how.music ? [clip, 'ears-music'] : [clip],
      wire: solo(how, EARS.lit[now.name]?.[voice] ?? []),
      as: now.name,
    })
  }
  const button = (name, on, press) => {
    const made = el('button', { type: 'button', onclick: press }, name)
    onSound(() => made.setAttribute('aria-pressed', String(on())))
    return made
  }
  const hearing = wordRow(
    'hear',
    button(
      'original',
      () => isOn('original'),
      () => (isOn('original') ? hush() : listen('original')),
    ),
    button(
      'you',
      () => isOn('you') || isOn('set'),
      () => (isOn(you) ? hush() : listen(you)),
    ),
  )
  const state = words('your vocal', ['as it came', 'as meek sets it'], (name) => {
    you = name === 'as it came' ? 'you' : 'set'
    if (isOn('you') || isOn('set')) listen(you)
    show()
  })

  const lead = el('p')
  const told = div('ears__told')
  const menu = GROUPS_OF_READINGS.map(([group, names]) => {
    const picks = names.map((name) => el('button', { type: 'button', onclick: () => pick(name) }, name))
    return { row: div('ears__group', el('p', { class: 'is-dim' }, group), div('mk-menu', picks)), picks, names }
  })

  function pick(name) {
    now = READINGS.find((one) => one.name === name)
    if (playing('ears')) listen(isOn('original') ? 'original' : you)
    show()
  }

  const isUnlit = () => EARS.lit[now.name][you].length === 0
  /** A voice in the middle has no sides. */
  const isSilent = () => SOLO[now.name].sides && isMissing(now, you)

  function show() {
    menu.forEach(({ picks, names }) => picks.forEach((made, i) => press(made, names[i] === now.name)))
    const wide = ['levels', 'balance'].includes(view())
    theirs.made.hidden = wide
    mine.made.hidden = wide
    both.made.hidden = !wide
    const says = now.says[you]
    theirs.amount.className = `card__amount ${amountOf(now, 'original') === 'can’t tell' ? 'is-dim' : 'is-original'}`
    const looks = says.unsure ? 'is-dim' : ['Match', 'Set'].includes(says.word) || says.advice?.startsWith('ok') ? '' : 'is-you'
    theirs.amount.textContent = amountOf(now, 'original')
    mine.amount.textContent = amountOf(now, you)
    both.amount.replaceChildren(span('is-original', amountOf(now, 'original')), span(looks, amountOf(now, you)))
    mine.amount.className = `card__amount ${looks}`
    for (const { ruler } of [theirs, mine]) {
      ruler.replaceChildren(
        ...RULERS[view() === 'fan' ? 'fan' : 'voice'].map(([at, text]) =>
          el('span', { style: `left: ${100 * at}%` }, text),
        ),
      )
    }
    both.ruler.replaceChildren(...rulerOfBoth())
    line.textContent = now.name === 'tone' && you === 'you' ? ', and the EQ meek sets' : ''
    lead.textContent = now.listens
    const { said, up } = SOLO[now.name]
    told.replaceChildren(
      facts(
        [says.word ? 'meek says' : 'meek check says', says.word ?? says.advice],
        ...(LIT[now.name] ? [['lit', LIT[now.name], isUnlit() && '. Yours has none in it']] : []),
        [
          'you hear',
          said,
          up > 0 && `, and all of it ${up} dB up`,
          isSilent() && '. Yours has none, so there is nothing to hear',
        ],
        ['close enough', now.close],
        ['turns', now.turns],
        ...(now.quiet ? [['stays quiet', now.quiet]] : []),
        ['exactly', span('is-dim', now.exactly)],
      ),
    )
    ;[theirs, mine, both].forEach(({ canvas }) => canvas.draw())
  }
  function rulerOfBoth() {
    if (view() === 'balance') {
      const floor = xOf(EARS.tone.floor)
      return [el('span', { style: 'left: 0' }, 'the singer'), el('span', { style: `left: ${100 * floor}%` }, 'the mix')]
    }
    const starts = EARS.lines.map(({ part }, i) => [part, i]).filter(([part, i]) => part !== EARS.lines[i - 1]?.part)
    return starts.map(([part, i]) =>
      el('span', { style: `left: calc((100% - 80px) * ${i / EARS.lines.length})` }, EARS.parts[part]),
    )
  }

  const { voice } = EARS
  const range = ([low, , high]) => `${Math.round(low)} to ${Math.round(high)} Hz`
  const body = guide(
    { id: 'ears', name: 'What meek hears', jp: '耳', asks: 'What does it listen to when it says Dry?' },
    div(
      'ears',
      div(
        'ears__menu',
        menu.map(({ row }) => row),
      ),
      div(
        'ears__body',
        lead,
        div('hearing', hearing, state.row),
        div('cards', theirs.made, mine.made, both.made),
        told,
      ),
    ),
    facts(
      [
        'pictures',
        `show one line of the demo song. The numbers count all ${EARS.lines.length}, and after a line the ${EARS.rests} with enough rest.`,
      ],
      [
        'pitch',
        `the original sings ${range(voice.orig)}, you ${range(voice.yours)}. Tone counts from ${Math.round(EARS.tone.floor)} Hz up: 1.5 times the higher middle pitch. Only a low cut reaches lower.`,
      ],
      [
        'tempo',
        `read from the off-vocal, to name a delay: ${EARS.delay.original.ms} ms is a ${EARS.delay.original.note}.`,
      ],
      ['parts', 'found in the off-vocal alone, wherever its sound changes for good. This song’s are named by hand.'],
    ),
    note('The same as a page to read: ', toSource('tests/contracts/ears.txt', 'every reading in words'), '.'),
  )
  state.pick('as it came')
  return body
}

const GROUPS_OF_READINGS = [...new Set(READINGS.map(({ group }) => group))].map((group) => [
  group.toLowerCase(),
  READINGS.filter((one) => one.group === group).map(({ name }) => name),
])
