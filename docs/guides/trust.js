/* How far to trust it: meek on better and worse files, and on chains it doesn't have. Every number comes from trust.mjs. */
const { files: TRIED, chains: MIXED, lamps: LAMP_NAMES, close: CLOSE, unnoticed: UNNOTICED, drowned: DROWNED } = TRUST
const isRight = (word) => word === 'Match'
/** What a lamp says when it can't tell. That is no mistake. */
const isUnsure = (word) => word === 'By ear'
/** The five lamps, small: a letter each. It is filled if meek hears a mistake, and in a frame if it can't tell. */
const lampRow = (words) =>
  span(
    'lamps',
    words.map((word, i) =>
      el(
        'i',
        { class: isRight(word) ? null : isUnsure(word) ? 'is-unsure' : 'is-wrong', 'aria-hidden': 'true' },
        LAMP_NAMES[i][0].toUpperCase(),
      ),
    ),
  )
/** What the lamps that don't say Match say, each in its own color. */
function lampsSay(words) {
  const off = words.flatMap((word, i) =>
    isRight(word) ? [] : [span(isUnsure(word) ? 'is-dim' : 'is-you', `${LAMP_NAMES[i]} ${word}`)],
  )
  return off.length ? off.flatMap((one, i) => (i ? [', ', one] : [one])) : ['Match on all five lamps']
}

/* ---------- 1: the files ---------- */
/** Where the voice alone is as loud, it is the voice. The rest is music that meek could not take out. */
function paintLeft(screen, { picture: sound }) {
  const [{ picture: alone }] = TRIED
  const at = (one, x, y) => {
    const row = Math.floor((y / screen.h) * one.rows) * one.columns
    return parseInt(one.dots[row + Math.floor((x / screen.w) * one.columns)], 16)
  }
  paintSound(screen, sound, (x, y) => (at(sound, x, y) <= at(alone, x, y) + 1 ? 'orig' : 'ink'))
  paintPlace(screen, 'files')
}

/** How many lines are sung. */
const LINES = TRIED[0].lines
const STATES = { right: 'right', wrong: 'wrong', quiet: 'says nothing' }

function files() {
  let at = TRIED.findIndex(({ short }) => short === 'two mp3s')
  const columns = TRIED.map(() => [])
  /** A cell that lights up with its column, and picks it. */
  function cell(i, cls, ...kids) {
    const made = el('td', { class: cls, onclick: () => pick(i) }, ...kids)
    columns[i].push(made)
    return made
  }
  const heads = TRIED.map(({ name, short }, i) =>
    el('button', { type: 'button', 'aria-label': name, onclick: () => pick(i) }, short),
  )
  const row = (name, cells) => el('tr', null, el('th', { scope: 'row' }, name), cells)
  const table = el(
    'table',
    { class: 'files' },
    el(
      'thead',
      null,
      el(
        'tr',
        null,
        el('td', null, aloud('reading')),
        heads.map((head) => el('th', { scope: 'col' }, head)),
      ),
    ),
    el(
      'tbody',
      null,
      row(
        'music left',
        TRIED.map(({ left }, i) =>
          cell(
            i,
            null,
            left === null
              ? [span('files__wide', 'none'), span('files__narrow', '-')]
              : [String(Math.round(left)), span('files__wide', ' dB')],
          ),
        ),
      ),
      TRIED[0].readings.map(({ name }, r) =>
        row(
          name,
          TRIED.map(({ readings }, i) => {
            const { state, text } = readings[r]
            return cell(
              i,
              `is-${state}`,
              el('i', { 'aria-hidden': 'true' }),
              aloud(STATES[state]),
              span('files__wide', text),
            )
          }),
        ),
      ),
      row(
        'lines found',
        TRIED.map(({ lines }, i) => cell(i, lines === LINES ? null : 'is-wrong', String(lines))),
      ),
      row(
        'lamps',
        TRIED.map(({ lamps }, i) => cell(i, null, lampRow(lamps), aloud(...lampsSay(lamps)))),
      ),
    ),
  )

  /* the one that is picked, to look at and to hear */
  const whose = span('')
  const canvas = picture('What meek gets out of these files', (screen) => paintLeft(screen, TRIED[at]), {
    shows: 'files',
  })
  const told = el('div', { class: 'files__told', 'aria-live': 'polite' })
  /** Whether you hear what meek gets, or the singer alone whatever is picked. */
  let isWithFile = true
  const isOn = () => playing('files') !== null
  const listen = () => void hear('files', `file-${isWithFile ? at : 0}`, { again: true })
  const button = (name, withFile) => {
    function toggle() {
      if (isOn() && isWithFile === withFile) return hush()
      isWithFile = withFile
      listen()
    }
    const made = el('button', { type: 'button', onclick: toggle }, name)
    onSound(() => press(made, isOn() && isWithFile === withFile))
    return made
  }

  function pick(i) {
    const isNew = i !== at
    at = i
    heads.forEach((head, k) => press(head, k === i))
    columns.forEach((cells, k) => cells.forEach((one) => one.classList.toggle('is-picked', k === i)))
    const { name, left, lines, readings, lamps } = TRIED[i]
    const wrong = readings.filter(({ state }) => state === 'wrong').map((one) => `${one.name} ${one.text}`)
    if (lines !== LINES) wrong.push(`${lines} lines for ${LINES}`)
    const quiet = readings.filter(({ state }) => state === 'quiet').map((one) => one.name)
    whose.textContent = `from ${name}`
    told.replaceChildren(
      facts(
        ['music left over', left === null ? 'none: nothing has to be taken out' : `${Math.round(left)} dB`],
        ['wrong', span(wrong.length ? 'is-you' : '', wrong.join(', ') || 'nothing')],
        ['says nothing', quiet.length ? `about ${quiet.join(', ')}` : 'about nothing: it reads them all'],
        ['a perfect copy', 'gets ', ...lampsSay(lamps)],
      ),
    )
    canvas.draw()
    if (isNew && isOn() && isWithFile) listen()
    else tell()
  }
  pick(at)
  return div(
    'trust',
    note(
      'One song as seven kinds of files, each checked with a perfect copy of its vocal. How far off is ',
      el('a', { href: '#ears' }, 'what meek hears'),
      '? ',
      span('is-wrong', 'Marked'),
      ' is too far for a match, and a dot means that it says nothing.',
    ),
    table,
    div(
      'files__picked',
      div(
        '',
        el('figure', { class: 'card' }, div('card__top', whose), canvas),
        note(span('is-original', 'the voice'), ', and ', span('is-ink', 'the music that is left in it')),
      ),
      div('', wordRow('hear', button('what meek gets', true), button('the singer alone', false)), told),
    ),
  )
}

/* ---------- 2: other chains ---------- */
/** How far apart two mixes can be here, in dB. */
const FAR = Math.ceil(Math.max(...MIXED.map(({ before }) => before)))
/** From where your vocal starts to where meek gets it: 0 dB is the original itself. */
function paintGap(screen, { before, after }) {
  const x = (db) => Math.round((db / FAR) * (screen.w - 5))
  const middle = screen.h >> 1
  screen.row(middle, 'line', 2)
  screen.box(0, 0, 1, screen.h, 'orig')
  for (let at = x(after); at < x(before); at += 2) screen.box(at, middle, 1, 2, 'dim')
  screen.box(x(before), middle - 2, 5, 6, 'dim')
  screen.box(x(after), middle - 3, 6, 8, after > CLOSE ? 'you' : 'ink')
}

function chains() {
  let at = 0
  let withMusic = false
  const rows = MIXED.map((one, i) =>
    el(
      'button',
      { type: 'button', class: 'chain', onclick: () => pick(i) },
      span('chain__name', one.name),
      span('chain__is', one.is),
      picture(null, (screen) => paintGap(screen, one)),
      span(
        'chain__after',
        aloud(', apart after: '),
        span(one.after > CLOSE ? 'is-wrong' : '', `${one.after.toFixed(1)} dB`),
      ),
      lampRow(one.lamps),
      aloud(`, before: ${one.before.toFixed(1)} dB. meek then says `, ...lampsSay(one.lamps)),
    ),
  )
  const clip = (who) => `chain-${at}-${who}`
  const isOn = (who) => playing('chains')?.endsWith(`-${who}`) ?? false
  function listen(who) {
    const name = clip(who)
    void hear('chains', name, { again: true, clips: withMusic ? [name, 'chain-music'] : [name], as: at })
  }
  const button = (who, name) => {
    const made = el('button', { type: 'button', onclick: () => (isOn(who) ? hush() : listen(who)) }, name)
    onSound(() => press(made, isOn(who)))
    return made
  }
  const music = words('with', ['the voice alone', 'the music'], (name) => {
    withMusic = name === 'the music'
    const who = ['original', 'set'].find(isOn)
    if (who) listen(who)
  })
  const card = (whose, who, color) => {
    const canvas = picture(
      `${who === 'original' ? 'The original' : 'Yours'}: the end of a verse and the start of a chorus`,
      (screen) => {
        paintSound(screen, MIXED[at].pictures[who], color)
        paintPlace(screen, 'chains')
      },
      { shows: 'chains' },
    )
    const ruler = div('ruler', el('span', { style: 'left: 0' }, 'verse'), el('span', { style: 'left: 50%' }, 'chorus'))
    return { canvas, made: el('figure', { class: 'card' }, div('card__top', whose), canvas, ruler) }
  }
  const cards = [
    card(span('is-original', 'original'), 'original', 'orig'),
    card(span('is-you', 'you, as meek sets it'), 'set', 'you'),
  ]
  const told = el('div', { 'aria-live': 'polite' })
  /** What is in the columns. A screen reader hears that in every row. */
  const head = el(
    'div',
    { class: 'chain chain__head', 'aria-hidden': 'true' },
    span('chain__name', 'mixed as'),
    span('chain__is', 'its chain'),
    span('chain__scale', span('', 'after'), span('', 'before')),
    span('chain__after', 'apart'),
    span('chain__lamps', 'lamps'),
  )

  function pick(i) {
    const who = ['original', 'set'].find(isOn)
    at = i
    rows.forEach((row, k) => press(row, k === i))
    const { is, set, lamps, before, after } = MIXED[i]
    told.replaceChildren(
      facts(
        ['the original is', is],
        ['meek sets', set],
        ['how close', `${before.toFixed(1)} dB apart before, ${after.toFixed(1)} dB after, and `, ...lampsSay(lamps)],
      ),
    )
    cards.forEach(({ canvas }) => canvas.draw())
    if (who) listen(who)
  }
  music.pick('the voice alone')
  pick(at)
  return div(
    'trust',
    note(
      `One singer mixed in ${MIXED.length} ways, and the same singer’s dry voice matched to each. meek has the original’s voice on a track of its own here. How far apart are the two?`,
    ),
    pane(`${MIXED.length} mixes of one singer`, div('log', head, rows)),
    div('hearing', wordRow('hear', button('original', 'original'), button('set', 'you')), music.row),
    div(
      'cards',
      cards.map(({ made }) => made),
    ),
    told,
  )
}

/* ---------- 3: what is left to you ---------- */
const quoted = (names) => names.map((name) => `“${name}”`).join(' and ')
const yourEars = () =>
  facts(
    ...(UNNOTICED.length
      ? [['five times Match', `is no proof. It says so for ${quoted(UNNOTICED)} too, and that isn’t close.`]]
      : []),
    ...(DROWNED.length
      ? [
          [
            'a reverb near 0 dB',
            `can be an echo that fills the rests. That is how it hears ${quoted(DROWNED)}, and then it sets no compressor either.`,
          ],
        ]
      : []),
    [
      'what comes and goes',
      'EQ, compressor, reverb and delay are one setting each for the whole song. Only the level moves with its parts and lines.',
    ],
    [
      'a second voice',
      'counts as the singer if it isn’t in the off-vocal: doubles, choirs, shouts. meek can’t add them to yours.',
    ],
    ['grit', 'None of the twelve readings hears distortion, only what it does to loudness and tone.'],
    [
      'long delays',
      'are never found over 1 s, and are missed from 0.75 s on if the rests are shorter than two repeats.',
    ],
    [
      'the singer',
      'The tone is only compared from 1.5 times the higher middle pitch. Below that you hear the singer, and yours stays yours.',
    ],
  )

/* ---------- the guide ---------- */
const trust = () =>
  guide(
    { id: 'trust', name: 'How far to trust it', jp: '信頼', asks: 'When is it wrong?' },
    step(1, 'It hears what your files let it hear', files()),
    step(2, 'It has five units, whatever the original was mixed with', chains()),
    step(3, 'Use your ears for the rest', yourEars()),
    note('The same as a page to read, and a real song’s numbers: ', toSource('docs/guides/trust.md', 'in words'), '.'),
  )
