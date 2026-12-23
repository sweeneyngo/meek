/* How far to trust it: meek on better and worse files, and on chains it doesn't have. Every number comes from trust.mjs. */
const { files: TRIED, chains: MIXED, lamps: LAMP_NAMES } = TRUST
const isRight = (word) => word === 'Match'

/** The five lamps, small: white where meek says Match. */
const lampRow = (words) =>
  span(
    'lamps',
    words.map((word) => el('i', { class: isRight(word) ? 'is-right' : null, 'aria-hidden': 'true' })),
  )
/** What the lamps that don't say Match say. */
const lampsSay = (words) => {
  const off = words.flatMap((word, i) => (isRight(word) ? [] : [`${LAMP_NAMES[i]} ${word}`]))
  return off.length ? off.join(', ') : 'Match on all five lamps'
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

const STATES = { right: 'right', wrong: 'wrong', quiet: 'says nothing' }

function files() {
  let at = TRIED.findIndex(({ short }) => short === '320k')
  const columns = TRIED.map(() => [])
  /** A cell that lights up with its column, and picks it. */
  function cell(i, cls, ...kids) {
    const made = el('td', { class: cls, onclick: () => pick(i) }, ...kids)
    columns[i].push(made)
    return made
  }
  const heads = TRIED.map(({ name, short, tiny }, i) =>
    el(
      'button',
      { type: 'button', 'aria-label': name, onclick: () => pick(i) },
      span('files__short', short),
      span('files__tiny', tiny),
    ),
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
        'music left over',
        TRIED.map(({ left }, i) =>
          cell(i, 'files__left', left === null ? 'none' : [String(Math.round(left)), span('files__unit', ' dB')]),
        ),
      ),
      TRIED[0].readings.map(({ name }, r) =>
        row(
          name,
          TRIED.map(({ readings }, i) => {
            const { state, text } = readings[r]
            return cell(i, `is-${state}`, el('i', { 'aria-hidden': 'true' }), aloud(STATES[state]), span('', text))
          }),
        ),
      ),
      row(
        'lines found',
        TRIED.map(({ lines }, i) => cell(i, lines < TRIED[0].lines ? 'is-few' : null, String(lines))),
      ),
      row(
        'lamps',
        TRIED.map(({ lamps }, i) => cell(i, null, lampRow(lamps), aloud(lampsSay(lamps)))),
      ),
    ),
  )

  /* the one that is picked, to look at and to hear */
  const whose = span('')
  const canvas = picture('What meek gets out of these files', (screen) => paintLeft(screen, TRIED[at]), {
    shows: 'files',
  })
  const told = div('files__told')
  const isOn = (i) => playing('files') === `file-${i}`
  const listen = (i) => (isOn(i) ? hush() : void hear('files', `file-${i}`, { again: true }))
  const got = el('button', { type: 'button', onclick: () => listen(at) }, 'what meek gets')
  const alone = el('button', { type: 'button', onclick: () => listen(0) }, 'the singer alone')
  onSound(() => {
    press(got, isOn(at) && at !== 0)
    press(alone, isOn(0))
  })

  function pick(i) {
    const wasHeard = isOn(at) && at !== 0
    at = i
    heads.forEach((head, k) => press(head, k === i))
    columns.forEach((cells, k) => cells.forEach((one) => one.classList.toggle('is-picked', k === i)))
    const { name, left, readings, lamps } = TRIED[i]
    const inState = (state) => readings.filter((one) => one.state === state).map((one) => one.name)
    const [wrong, quiet] = [inState('wrong'), inState('quiet')]
    whose.textContent = `from ${name}`
    got.disabled = i === 0
    told.replaceChildren(
      facts(
        ['music left over', left === null ? 'none: nothing has to be taken out' : `${Math.round(left)} dB`],
        ['wrong', span(wrong.length ? 'is-you' : '', wrong.join(', ') || 'nothing')],
        ['says nothing', quiet.length ? `about ${quiet.join(', ')}` : 'about nothing: it reads them all'],
        ['a perfect copy', 'gets ', span(lamps.every(isRight) ? '' : 'is-you', lampsSay(lamps))],
      ),
    )
    canvas.draw()
    if (wasHeard) listen(i)
    else tell()
  }
  pick(at)
  return div(
    'trust',
    table,
    div(
      'files__picked',
      div(
        '',
        el('figure', { class: 'card' }, div('card__top', whose), canvas),
        note(span('is-original', 'the voice'), ', and in white the music that is left in it'),
      ),
      div('', wordRow('hear', got, alone), told),
    ),
  )
}

/* ---------- 2: other chains ---------- */
/** How far apart two mixes can be here, in dB. */
const FAR = Math.ceil(Math.max(...MIXED.map(({ before }) => before)))
/** As close as the textbook chain, and one dB more, is as close as meek gets. */
const CLOSE = MIXED[0].after + 1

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
      span(`chain__after${one.after > CLOSE ? ' is-you' : ''}`, `${one.after.toFixed(1)} dB`),
      lampRow(one.lamps),
      aloud(`. Before: ${one.before.toFixed(1)} dB. meek then says ${lampsSay(one.lamps)}.`),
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
    for (const who of ['original', 'set']) if (isOn(who)) listen(who)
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
  const told = div('')

  function pick(i) {
    const who = ['original', 'set'].find(isOn)
    at = i
    rows.forEach((row, k) => press(row, k === i))
    const { is, set, lamps, after } = MIXED[i]
    told.replaceChildren(
      facts(
        ['the original is', is],
        ['meek sets', set],
        [
          'how close',
          `${after.toFixed(1)} dB apart, and `,
          span(lamps.every(isRight) ? '' : 'is-you', lampsSay(lamps)),
        ],
      ),
    )
    cards.forEach(({ canvas }) => canvas.draw())
    if (who) listen(who)
  }
  music.pick('the voice alone')
  pick(at)
  return div(
    'trust',
    pane('nine mixes of one singer', div('log', rows)),
    div('ears__bar', wordRow('hear', button('original', 'original'), button('set', 'you')), music.row),
    div(
      'ears__cards',
      cards.map(({ made }) => made),
    ),
    told,
  )
}

/* ---------- the guide ---------- */
const trust = () =>
  guide(
    { id: 'trust', name: 'How far to trust it', jp: '信頼', asks: 'When is it wrong?' },
    step(1, 'It hears what your files let it hear', files()),
    step(2, 'It has five units, whatever the original was mixed with', chains()),
    step(3, 'Use your ears for'),
    note('The same as a page to read, with a real song’s numbers: ', toSource('docs/guides/trust.md', 'in words'), '.'),
  )
