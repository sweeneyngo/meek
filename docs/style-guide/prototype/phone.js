/* ---------- meek on a phone: one pane at a time ----------
 * Three ways to get from one pane to the next, around the same panes. `index.html?screen=phone` shows the pick and
 * `&way=words` another one, so this word is the whole pick. docs/decisions/phone.md says why it is this one. */
const PICK = 'path'

/** How much room an element has: in pixels, and across in digits of its own typeface. `lies` when its style sheet puts what
 * is in it side by side. */
function useRoom() {
  const ref = useRef(null),
    [room, setRoom] = useState({ wide: 0, high: 0, digits: 0, lies: false })
  useLayoutEffect(() => {
    const el = ref.current,
      ruler = el.appendChild(document.createElement('i')), // as long as 100 digits, so it changes once a typeface is there
      look = () => {
        if (!el.clientWidth) return // hidden while someone types
        const { clientWidth: wide, clientHeight: high } = el,
          lies = getComputedStyle(el).flexDirection === 'row'
        setRoom({ wide, high, digits: (100 * wide) / ruler.offsetWidth, lies })
      },
      watch = new ResizeObserver(look)
    ruler.style.cssText = 'position: absolute; right: 100%; visibility: hidden; width: 100ch'
    look()
    watch.observe(el)
    watch.observe(ruler)
    return () => {
      watch.disconnect()
      ruler.remove()
    }
  }, [])
  return [ref, room]
}
const bare = (label, onClick, className) => h(Button, { kind: 'bare', className, onClick }, label)
const does = (label, onPick, accent) => ({ label, onPick, accent })

/* ---------- one block, open ---------- */
/* Heights: the lowest a picture gets, a row to press, a knob with its name and number, a line below that. */
const PICTURE = 64,
  THUMB = 44,
  KNOB = 90,
  LINE = 17,
  GAP = 6
/** How an open block uses its room. Picture and knobs stand side by side when the phone `lies` down, and on a low screen
 * the two rows of an EQ become one. `each` is how many knobs are left room for, and `brief` that none has room for its
 * target and its time in ms: the target is beside the number in hand too. */
function fit({ high, lies }, { digits }, { bands, styles }, knobs, flows) {
  const below = Math.max(1, ...knobs.map((k) => (k.target == null ? 0 : 1) + (k.note[0] === '=' ? 1 : 0))),
    full = KNOB + LINE * below,
    across = clamp(Math.floor(digits / 11), 2, Math.max(2, knobs.length)),
    under = (rows) => PICTURE + rows * (THUMB + GAP),
    tight = !!bands && !flows && !lies && high < under(3) + full,
    rows = bands ? (tight ? 2 : 3) : styles ? 2 : 1,
    left = high + GAP - (lies ? (bands ? THUMB + GAP : 0) : under(rows)),
    brief = !flows && below > 1 && left < full + GAP,
    cell = brief ? KNOB + LINE : full
  return { cell, across, tight, brief, each: across * (flows ? 9 : clamp(Math.floor(left / (cell + GAP)), 1, 9)) }
}
/** The knob a thumb has hold of. Its number stands here, above the thumb, with everything else that can be done to it. With
 * an empty `targetText` the place stays, or `+` would slide under the thumb that just took the target. */
function InHand({ label, text, targetText, note, onHold, onStep, onType, onTake, onNote }) {
  const [box, { wide, digits }] = useRoom(),
    /* what two buttons and an arrow leave, in digits: 9 for the target, 12 for a large value, 16 for a value and a note */
    left = digits * (1 - (2 * THUMB + 36) / wide)
  return h(
    'div',
    {
      ref: box,
      className: cx('mk-hand', !(left >= 9 + 12) && 'mk-hand--tight'),
      role: 'group',
      'aria-label': label + ', in hand',
      onClickCapture: onHold,
    },
    btn({ 'aria-label': label + ', a little less', onClick: () => onStep?.(-1) }, '-'),
    btn(
      { className: 'mk-hand__value', 'aria-label': `Type a value for ${label}, now ${text}`, onClick: onType },
      h('span', { className: 'is-dim' }, label),
      h('span', { className: 'mk-hand__number' }, text),
    ),
    btn({ 'aria-label': label + ', a little more', onClick: () => onStep?.(1) }, '+'),
    /* the knob still shows its note, and typing one follows the tempo */
    note && left >= 9 + 16 && btn({ className: 'mk-hand__note', onClick: onNote }, note),
    targetText === ''
      ? h('span', { className: 'mk-hand__target' })
      : targetText &&
          btn(
            { className: 'mk-hand__target', 'aria-label': 'Take ' + targetText + ', as meek would', onClick: onTake },
            '→ ' + targetText,
          ),
  )
}
/** One block: its picture, the knob in hand, and all its knobs. Nothing here scrolls, so a thumb on a knob can only turn it.
 * Knobs without room are behind `more`. With `flows` it is as long as it gets, for a page that scrolls. */
function OpenBlock({ flows, ...e }) {
  const [box, room] = useRoom(),
    [dials, own] = useRoom(),
    [held, setHeld] = useState(null),
    [page, setPage] = useState(0),
    [covered, setCovered] = useState(false),
    band = e.bands?.find((b) => b.chosen),
    knobs = e.bands ? e.dials : e.knobs,
    { lies } = room,
    { cell, across, tight, brief, each } = fit(room, own, e, knobs, flows),
    first = page * each < knobs.length ? page * each : 0,
    shown = knobs.slice(first, first + each),
    isLast = first + each >= knobs.length,
    /* a flag on the picture may move one that is behind `more` */
    hand = knobs.find((k) => k.label === held) || shown.find((k) => k.target != null) || shown[0],
    turnPage = () => {
      setHeld(null)
      setPage(isLast ? 0 : page + 1)
    }
  /** A finger on the picture covers what it moves, so that is written along the top. */
  const over = (label, grab) => (ev) => {
    grab(ev)
    if (!ev.defaultPrevented) return // a second finger, which has to wait
    const off = ({ pointerId }) => {
      if (pointerId !== ev.pointerId) return
      setCovered(false)
      window.removeEventListener('pointerup', off)
      window.removeEventListener('pointercancel', off)
    }
    window.addEventListener('pointerup', off)
    window.addEventListener('pointercancel', off)
    setCovered(true)
    setHeld(label)
  }
  const says = band
    ? [`${band.n} ${TYPES[band.type]}`, band.freq, band.gain !== '-' && band.gain, band.q]
    : [hand?.label, hand?.text]
  const tip = says.filter(Boolean).map((s) => s.replace(/ /g, '\u00a0')) // a line of it breaks between two numbers
  const row = (...kids) => h('div', { className: 'mk-open__row' }, ...kids)
  const ofBand = band && [
    h(Select, { key: 'kind', label: 'Kind of band', options: band.types, value: band.type, onPick: band.onType }),
    h(Words, {
      key: 'is',
      name: 'This band',
      items: [
        { label: 'on', on: band.on, onPick: band.onPower },
        { label: 'dynamic', on: band.dynamic, onPick: band.onDynamic },
      ],
    }),
    h(Button, { key: 'remove', kind: 'bare', className: 'mk-open__end is-dim', onClick: band.onDrop }, 'remove'),
  ]
  return h(
    'div',
    { ref: box, className: cx('mk-open', flows && 'mk-open--flows') },
    h(
      'div',
      { className: 'mk-open__top' },
      h(Plot, {
        ...e.plot,
        tip: covered && tip.join(' '),
        points: e.plot.points.map((p) => ({ ...p, onGrab: over('frequency', p.onGrab) })),
        levels: e.plot.levels.map((p) => ({ ...p, onGrab: over('threshold', p.onGrab) })),
        times: e.plot.times.map((p) => ({ ...p, onGrab: over(p.knob, p.onGrab) })),
      }),
      (e.styles || e.bands || knobs.length > each) &&
        row(
          e.styles && h(Words, { name: 'Style', items: e.styles }),
          e.bands &&
            h(Words, {
              name: 'Bands',
              items: e.bands.map((b) => ({ label: String(b.n), on: b.chosen, onPick: b.onPick })),
            }),
          e.bands && bare('+ band', e.addBand[0].onPick),
          tight && ofBand,
          knobs.length > each && bare(isLast ? 'back' : 'more', turnPage, 'mk-open__end'),
        ),
      band && !tight && !lies && row(ofBand),
      hand &&
        h(InHand, {
          ...hand,
          targetText: band ? undefined : hand.target == null ? '' : hand.targetText,
          onHold: () => setHeld(hand.label),
        }),
    ),
    h(
      'div',
      { className: 'mk-open__knobs' },
      band && lies && row(ofBand),
      h(
        'div',
        {
          ref: dials,
          className: 'mk-dials',
          style: { gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`, gridAutoRows: cell },
        },
        shown.map((k) =>
          h(Knob, {
            key: k.label,
            ...k,
            note: k.note[0] === '=' ? k.note : '',
            targetText: brief && k.note[0] === '=' ? '' : k.targetText,
            held: k === hand,
            onHold: () => setHeld(k.label),
          }),
        ),
      ),
    ),
  )
}

/* ---------- the whole mix ---------- */
/** How each word looks that a block can say about itself. Any other one says what is off. */
const SAYS = { match: '', off: '', close: 'is-dim', 'by ear': 'is-dim' }
/** A block as a row: its name, what it does, how it compares, what it is set to, and its switch. */
function Step({ name, value, word, on, chosen, locked, paint, label, onPick, onPower }) {
  return h(
    'div',
    { className: cx('mk-step', !on && 'is-off', chosen && 'is-chosen') },
    btn(
      {
        className: 'mk-step__open',
        'aria-label': ['Open ' + label, word, locked && 'locked'].filter(Boolean).join(', '),
        onClick: onPick,
      },
      h('span', { className: 'mk-step__name' }, name, locked && h(Lock)),
      h(Picture, { paint, small: true }),
      h(
        'span',
        { className: 'mk-step__says' },
        h('span', { className: SAYS[word] ?? 'is-you' }, word),
        h('span', { className: 'is-dim' }, value),
      ),
    ),
    h(Power, { on, name, onClick: onPower }),
  )
}
/** The chain as rows, in the order of the sound. What is in a lane stands under its split, and `open` under the block it
 * belongs to. */
const Steps = ({ steps, open, onAdd }) =>
  h(
    'div',
    { className: 'mk-steps' },
    steps.map(({ inLane, ...b }) =>
      h('div', { key: b.id, className: cx(inLane && 'mk-steps__lane') }, h(Step, b), b.chosen && open),
    ),
    h(Button, { onClick: onAdd }, '+ add a block'),
  )
const blocksOf = (v) =>
  [...v.chain, ...v.sends, v.fader].flatMap((b) => [
    b,
    ...(b.lanes || []).flatMap((l) => l.items.map((x) => ({ ...x, inLane: true }))),
  ])
const stepsOf = (v, onOpen, open) =>
  blocksOf(v).map((b) => ({
    ...blockOf(b),
    word: b.word,
    inLane: b.inLane,
    chosen: !!open && b.here,
    onPick: () => onOpen(b),
  }))
/** The readings, and what counts towards the score. */
const Against = ({ v }) =>
  h(
    'div',
    { className: 'mk-against' },
    h(Words, { label: 'match', items: v.cares.map(wordOf) }),
    h(Words, { label: 'how close', items: v.nears.map(wordOf) }),
    h(Readings, CONTENT.readings.props(v)),
  )
/** What to set in your DAW, track by track, in the words of its own plug-ins. */
function Tracks({ v }) {
  const part = (name, ...kids) => h('section', { key: name }, h('h2', { className: 'mk-label is-you' }, name), ...kids)
  return h(
    'div',
    { className: 'mk-tracks' },
    h(Select, {
      label: 'Your DAW',
      options: v.daws.map((d) => d.label),
      value: v.daws.find((d) => d.on).label,
      onPick: (k) => v.daws.find((d) => d.label === k).go(),
    }),
    v
      .tracks()
      .filter((t) => t.plugs.length)
      .map((t) =>
        part(
          t.name,
          ...t.plugs.map((p) =>
            h(
              'div',
              { key: p.name },
              h('h3', null, p.plugin, ' ', h('span', { className: 'is-dim' }, p.on ? p.name : p.name + ', off')),
              h(Pairs, { rows: p.rows }),
            ),
          ),
        ),
      ),
    v.lifts.length > 0 &&
      part(
        'volume moves',
        h(Pairs, { rows: v.lifts.map((l) => ({ label: l.aria.toLowerCase(), value: l.label.replace('verb ', '') })) }),
      ),
  )
}

/* ---------- adding things ---------- */
/** The song before anyone sang to it. */
const unsung = (s) => paintSong(s, { st: null, ear: 'original' })
/** The step all of this is for: your vocal goes in. `voice` is none, busy, wrong or there. */
function YourVocal({ v, voice, listen, waits }) {
  const [whole, setWhole] = useState(false),
    said = {
      busy: [{ text: 'reading it, 38 MB' }, { text: 'listening to it' }],
      wrong: [{ text: 'no sung phrases found in the vocal. Pick the file with your voice on it.', kind: 'wrong' }],
    }[voice]
  return h(
    'div',
    { className: 'mk-form' },
    h(Picture, {
      paint: waits ? unsung : v.songRef.paint,
      label: waits
        ? 'The original above the line, and room for you below it'
        : 'The original above the line, you below it',
    }),
    waits
      ? h('p', null, 'Your vocal for night-train, rendered from the start of the song.')
      : h('p', null, 'take-02.wav', h('span', { className: 'is-dim' }, ', from the start of the song')),
    h(Words, {
      label: 'it is',
      items: [
        { label: 'only my vocal', on: !whole, onPick: () => setWhole(false) },
        { label: 'my whole mix', on: whole, onPick: () => setWhole(true) },
      ],
    }),
    said && h(Log, { lines: [{ text: 'vocal take-02.wav' }, ...said.map((x) => ({ kind: 'result', ...x }))] }),
    voice !== 'busy' &&
      h(
        Button,
        { kind: voice === 'there' ? 'plain' : 'main', onClick: listen },
        voice === 'there' ? 'pick another file' : 'pick a file',
      ),
    voice === 'there' &&
      h(Rows, { rows: v.takes.map((t) => ({ name: 'take ' + t.n, about: t.note, value: t.score, onPick: t.go })) }),
  )
}
const FILES = {
  'original song': 'with the voice on it',
  'off-vocal': 'the music you mix on',
  'original voice alone': 'only if you have it',
}
/** A new song: its files, and its parts if meek should not guess them. */
function NewSong({ onDone }) {
  const [has, setHas] = useState({ 'original song': 'night-train.flac' }),
    typed = { autoComplete: 'off', autoCapitalize: 'none', spellCheck: false }
  return h(
    'form',
    { className: 'mk-form', onSubmit: (e) => (e.preventDefault(), onDone()) },
    h('label', null, 'name', h('input', { defaultValue: 'night-train', ...typed })),
    Object.entries(FILES).map(([name, about]) =>
      h(
        'div',
        { key: name, className: 'mk-form__file' },
        h('span', null, name, h('span', { className: 'is-dim' }, has[name] || about)),
        h(
          Button,
          {
            label: `${has[name] ? 'Change' : 'Pick'} the ${name}`,
            onClick: () => setHas({ ...has, [name]: name + '.flac' }),
          },
          has[name] ? 'change' : 'pick',
        ),
      ),
    ),
    h(
      'label',
      null,
      'parts, if you want to name them',
      h('input', { placeholder: '0:00 intro, 0:14 verse', ...typed }),
    ),
    h(Button, { kind: 'main', type: 'submit' }, 'listen to it'),
  )
}
/** What else is there, made up. One that can't be opened says why, and what to do about it. */
const SONGS = [
  { name: 'harbour', about: '2 takes', value: '91 %' },
  { name: 'paper-moon', about: 'no vocal yet' },
  {
    name: 'kite',
    about: h('span', { className: 'is-you' }, '! its last check is damaged. Add your vocal again.'),
  },
]
const Songs = ({ v, go, back }) =>
  h(
    'div',
    { className: 'mk-form mk-songs' },
    h(Rows, {
      first: '11ch',
      rows: [{ name: v.song, about: `${v.takes.length} takes`, value: v.pct + ' %' }, ...SONGS].map((r) => ({
        ...r,
        onPick: back,
      })),
    }),
    h(Button, { kind: 'plain', onClick: () => go('new') }, 'new song'),
  )
/** Every kind of block that can go where you want one. */
const Kinds = ({ v, go }) =>
  h(Menu, {
    label: 'Add a block',
    first: '7ch',
    row: THUMB,
    items: v.choices.map((z) => ({ label: z.name, about: z.about, accent: true, onPick: () => (z.go(), go('block')) })),
  })
const Looks = ({ v }) =>
  h(
    'div',
    { className: 'mk-form' },
    themes(v, 104),
    faces(v, 'minmax(104px, 1fr)', 'auto-fill'),
    h('div', { className: 'mk-room__grid' }, texture(v)),
  )
/** The song with room to work in. Some of its parts are narrower than a thumb, so they are picked from the words below, and
 * the ones narrower than their name go without. */
function WholeSong({ v }) {
  const [box, room] = useRoom(),
    song = CONTENT.song.props(v),
    names = song.parts.map(({ onPick, name, ...z }) => ({
      ...z,
      name: (z.to - z.from) * room.digits > name.length + 1 ? name : '',
    }))
  return h(
    'div',
    { ref: box, className: 'mk-whole' },
    h(Song, {
      ...song,
      parts: names,
      lifts: song.lifts.map((l) => ({ ...l, label: l.label.replace(' dB', '\u00a0dB') })),
    }),
    h(Words, { label: 'part', items: v.parts.map(wordOf) }),
    h(Words, { label: 'hear', items: v.ears.map(wordOf) }),
    h(
      'div',
      { className: 'mk-whole__tempo' },
      'tempo',
      h(Stepper, {
        label: 'Tempo',
        less: 'Slower',
        more: 'Faster',
        value: v.bpm + ' bpm',
        onStep: (n) => (n < 0 ? v.slower() : v.faster()),
        onType: v.typeBpm,
      }),
    ),
  )
}

/* ---------- what stays on the screen ---------- */
/** What is in the middle and what can be done with it, then how close you are. What lies over the rest has a cross instead
 * of the list. */
const Top = ({ title, word, locked, list, power, onClose, open, onOpen, children }) =>
  h(
    Fragment,
    null,
    h(
      'header',
      { className: 'mk-top' },
      h(
        'div',
        { className: 'mk-top__what' },
        onClose
          ? h('h1', { className: 'mk-top__name mk-label' }, title)
          : btn(
              { className: 'mk-top__name', 'aria-expanded': !!open, onClick: () => onOpen(!open) },
              h('span', { className: 'mk-label' }, title),
              locked && h(Lock),
              h('span', { 'aria-hidden': true }, '▼'),
            ),
        word && h('span', { className: 'mk-top__word' }, word),
      ),
      power,
      onClose &&
        btn({ className: 'mk-top__close', 'aria-label': 'Close', onClick: onClose }, h(Icon, { name: 'close' })),
    ),
    children && h('div', { className: 'mk-top__end' }, children),
    open && h('div', { className: 'mk-behind', onClick: () => onOpen(false) }),
    open &&
      h(Menu, {
        className: 'mk-pop',
        label: `What to do with ${title}`,
        columns: 2,
        row: THUMB,
        items: list.map((x) => ({ ...x, onPick: () => (onOpen(false), x.onPick()) })),
      }),
  )
/** Places to go, on one line. The one you are at stays in view when they are wider than the phone. */
function Path({ label, words }) {
  const line = useRef(null)
  useLayoutEffect(() => {
    const el = line.current,
      now = el.querySelector('[aria-current]'),
      middle = (x) => x.getBoundingClientRect().left + x.offsetWidth / 2,
      look = () => now && (el.scrollLeft += middle(now) - middle(el)),
      watch = new ResizeObserver(look)
    look()
    watch.observe(el)
    if (now) watch.observe(now) // wider or narrower, once a typeface is there
    return () => watch.disconnect()
  }, [words.map((w) => [w.mark, w.name, w.here]).join()])
  return h(
    'nav',
    { ref: line, className: 'mk-path', 'aria-label': label },
    words.map((w) =>
      btn(
        {
          key: w.name,
          className: cx(w.on === false && 'is-off'),
          'aria-current': w.here ? 'page' : undefined,
          disabled: w.waits,
          onClick: w.onPick,
        },
        w.mark && h('span', { className: 'mk-path__mark' }, w.mark),
        h('span', { className: 'mk-path__word' }, w.name),
      ),
    ),
  )
}
/** What stands before a block when you type the chain. A lane is in brackets. */
const markOf = (lane, was) => {
  const [inside, before] = [lane, was].map((x) => !!x?.includes('.'))
  if (inside) return !before ? '(' : lane === was ? '|' : '+'
  return (before ? ') ' : '') + (lane === 's' ? '>' : '|')
}
/** The chain as places to go, from your vocal to the mix. */
const pathOf = ({ v, at, go, waits }) => [
  { name: 'vocal', here: at === 'vocal', onPick: () => go('vocal') },
  ...v.pips.map((b, i) => ({
    mark: markOf(b.lane, v.pips[i - 1]?.lane),
    name: b.name,
    on: b.on,
    here: at === 'block' && b.here,
    waits,
    onPick: () => (b.pick(), go('block')),
  })),
  { mark: '=', name: 'mix', here: !!WHOLE[at], waits, onPick: () => go('chain') },
]
/** Play, where you are in the song, and whose voice you hear. The song opens from here. */
const Deck = ({ play, paint, head, clock, original, open, waits, onPlay, onOpen, onFlip }) =>
  h(
    'div',
    { className: 'mk-deck' },
    h(Button, { kind: 'chosen', onClick: onPlay }, play),
    btn(
      {
        className: cx('mk-deck__song', open && 'is-chosen'),
        'aria-label': `The song, at ${clock}`,
        'aria-expanded': !!open,
        disabled: waits,
        onClick: onOpen,
      },
      h(Picture, { paint, small: true }),
      h('span', { className: 'mk-song__head', style: { left: head } }),
      h('span', { className: 'mk-deck__clock' }, clock),
    ),
    btn(
      {
        className: 'mk-deck__hear',
        'aria-label': `You hear ${original ? 'the original' : 'yourself'}. Press for the other`,
        disabled: waits,
        onClick: onFlip,
      },
      h('span', { className: cx(original && 'is-on') }, 'original'),
      h('span', { className: cx(!original && 'is-on') }, 'you'),
    ),
  )
const deckOf = ({ v, at, go, back, waits }) => {
  const original = waits || v.ears[0].on,
    open = at === 'song'
  return {
    play: v.playLabel,
    paint: waits ? unsung : v.songRef.paint,
    head: v.head,
    clock: v.clock,
    original,
    open,
    waits,
    onPlay: v.play,
    onOpen: () => (open ? back() : go('song')),
    onFlip: v.ears[original ? 1 : 0].go,
  }
}
/** The last line, with `undo` beside it for a knob that was brushed. */
const Last = ({ v, ask, isAnswer }) =>
  h(
    'div',
    { className: cx('mk-last', v.cmdOpen && 'is-open', isAnswer && 'is-answer') },
    h(CommandLine, {
      last: v.last,
      wrong: v.lastColor === 'var(--you)',
      open: v.cmdOpen,
      value: v.cmd,
      hints: v.hints.map((z) => ({ label: z.t, about: z.about, on: z.on, onPick: () => ask(z.go) })),
      onOpen: v.openCmd,
      onChange: v.typed,
      onKey: (e) => ask(() => v.cmdKey(e)),
      inputRef: v.prompt,
    }),
    bare(v.cmdOpen ? 'close' : 'undo', v.cmdOpen ? v.shutCmd : v.undo),
  )

/* ---------- the three ways ---------- */
/** What can stand in the middle. The ones with a title of their own lie over the rest and have a cross. */
const PANE = {
  vocal: { title: 'vocal', draw: (p) => h(YourVocal, p) },
  block: { draw: ({ v }) => h(OpenBlock, { key: v.ed.name, ...CONTENT.editor.props(v) }) },
  chain: {
    draw: ({ v, go, add }) => h(Steps, { steps: stepsOf(v, (b) => (b.pick(), go('block'))), onAdd: () => add() }),
  },
  readings: { draw: ({ v }) => h(Against, { v }) },
  daw: { draw: ({ v }) => h(Tracks, { v }) },
  song: { title: 'song', over: 1, draw: ({ v }) => h(WholeSong, { v }) },
  add: { title: 'add a block', over: 1, draw: (p) => h(Kinds, p) },
  new: {
    title: 'new song',
    over: 1,
    draw: ({ app, go, setVoice }) =>
      h(NewSong, { onDone: () => (setVoice('none'), app.say('new song night-train'), go('vocal')) }),
  },
  songs: { title: 'songs', over: 1, draw: (p) => h(Songs, p) },
  look: { title: 'look', over: 1, draw: ({ v }) => h(Looks, { v }) },
}
const isSame = (a, b) => a?.at === b.at && a.id === b.id
/** The places you came through, and which of them you are at. A block is a place of its own, by its `id`. What lies over the
 * rest is closed once you go on from it. With `keeps`, the browser's history is as deep, and one deeper while something
 * `isOpen`: so the phone's own way back closes that first, then goes to the place before, and leaves meek from the first. */
function useTrail({ first, isOpen, keeps, onVisit }) {
  const [trail, setTrail] = useState({ places: [first], n: 0 }),
    { places, n } = trail,
    deep = n + (isOpen ? 1 : 0),
    moving = useRef(false), // the browser is on its way to where we already are
    visit = (to) => {
      onVisit(places[to])
      setTrail({ places, n: to })
    }
  useLayoutEffect(() => {
    if (!keeps) return
    const follow = () => {
        let is = history.state?.n ?? 0
        moving.current = is > deep
        if (is > deep) history.go(deep - is)
        /* a new step in the browser takes away those that forward led to, so they go here too */
        if (is < deep && places.length > n + 1) setTrail({ places: places.slice(0, n + 1), n })
        while (is < deep) history.pushState({ n: ++is }, '')
      },
      moved = () => (moving.current ? follow() : visit(Math.min(history.state?.n ?? 0, places.length - 1)))
    if (!moving.current) follow()
    window.addEventListener('popstate', moved)
    return () => window.removeEventListener('popstate', moved)
  }, [deep, trail])
  return {
    here: places[n],
    go: (next) =>
      setTrail(({ places, n }) => {
        const left = places.slice(0, n + 1)
        while (!PANE[next.at].over && PANE[left.at(-1)?.at]?.over) left.pop()
        if (!isSame(left.at(-1), next)) left.push(next)
        return { places: left, n: left.length - 1 }
      }),
    back: n > 0 && (() => visit(n - 1)),
    /** Forgets every place that is gone. If you are at one, you see the mix. */
    keep(isThere) {
      if (places.every(isThere)) return
      const left = places.slice(0, n + 1).filter(isThere)
      if (!isThere(places[n])) left.push({ at: 'chain' })
      const own = left.filter((p, i) => !isSame(left[i - 1], p))
      setTrail({ places: own, n: own.length - 1 })
    },
  }
}
/** Where you are, and what a press does there. The three ways only put it in different places. */
function usePhone({ place = 'chain', vocal = 'there', open, type, keeps, ...start }) {
  const last = vocal !== 'there' && 'new song night-train',
    [v, app] = useMeek({ route: 'simple', panes: ['chain', 'editor', 'song', 'type'], last, ...start }),
    [voice, setVoice] = useState(vocal),
    [isListed, setListed] = useState(!!open),
    [asked, setAsked] = useState(null),
    spot = (at) => (at === 'block' ? { at, id: app.state.sel } : { at }),
    trail = useTrail({
      first: spot(place),
      isOpen: isListed || v.cmdOpen,
      keeps,
      onVisit({ id = app.state.sel }) {
        setListed(false)
        setAsked(null)
        app.setState({ cmd: null, ...(id !== app.state.sel && { sel: id, band: 0 }) })
      },
    }),
    ids = blocksOf(v).map((b) => b.id),
    isThere = ({ at, id }) => at !== 'block' || ids.includes(id),
    at = isThere(trail.here) ? trail.here.at : 'chain',
    now = useRef(at),
    had = useRef(0), // bands
    wait = useRef(0),
    go = (to) => {
      setListed(false)
      trail.go(spot(to))
    },
    /* what you type or pick from a list gets an answer, also where the last line has no room */
    ask = (run) => {
      setAsked(app.state.log)
      run()
    },
    add = (slot) => {
      app.setState({ menu: { slot } })
      go('add')
    },
    /* listening goes on while you look at something else or have a list open, and leaves you there */
    listen = () => {
      setVoice('busy')
      wait.current = setTimeout(() => {
        setVoice('there')
        app.say('vocal take-02.wav')
        if (now.current === 'vocal') go('chain')
      }, 1400)
    }
  now.current = isListed || v.cmdOpen ? null : at
  app.shown = () => voice === 'there' && go('block')
  useEffect(() => {
    if (type != null) app.prefill(type)
    return () => clearTimeout(wait.current)
  }, [])
  /* an answer is there until the next press, and pressing the answer itself opens the line */
  useEffect(() => {
    if (v.cmdOpen) setAsked(null)
  }, [v.cmdOpen])
  /* what `remove`, `undo` or another take took away can be neither open nor chosen */
  useLayoutEffect(() => {
    const { sel, band } = app.state,
      n = v.ed.bands.length
    if (!ids.includes(sel)) app.setState({ sel: ids[0], band: 0 })
    else if (n && n < had.current && n <= band) app.setState({ band: n - 1 })
    had.current = n
    trail.keep(isThere)
    if (at === 'block' && trail.here.id !== sel) go('block')
  })
  return {
    v,
    app,
    at,
    go,
    add,
    ask,
    back: trail.back || (() => go('chain')),
    voice,
    setVoice,
    listen,
    waits: voice !== 'there',
    isListed,
    setListed,
    isAnswer: !!asked && asked !== app.state.log,
    hush: () => setAsked(null),
  }
}
/** The part of the window above the keyboard. iOS lays its keyboard over the page and moves the page up behind it. */
function useWindow() {
  const [room, setRoom] = useState(null)
  useEffect(() => {
    const eye = window.visualViewport,
      look = () => setRoom(eye.scale > 1 ? null : { height: eye.height, top: eye.offsetTop })
    eye.addEventListener('resize', look)
    eye.addEventListener('scroll', look)
    return () => {
      eye.removeEventListener('resize', look)
      eye.removeEventListener('scroll', look)
    }
  }, [])
  return room
}
/** What can be done with what is in the middle. It ends with what the last line is for, which goes away on a low screen. */
function listOf({ v, app, at, go, add, ask }) {
  const e = v.ed,
    moves = e.moves
      ? [
          does('earlier', () => e.shift(-1)),
          does('later', () => e.shift(2)),
          does('+ before', () => add(e.slots[0])),
          does('+ after', () => add(e.slots[1])),
          does('copy', e.twin),
          does('remove', e.drop),
        ]
      : [],
    own =
      at === 'block'
        ? [
            does('match ' + e.name, e.match, true),
            does(e.lockLabel, e.lock),
            ...moves,
            ...(e.canSplit ? [does('parallel', e.beside)] : []),
          ]
        : [
            does('songs', () => go('songs')),
            does('look', () => go('look')),
            does('save as a take', () => app.run('save')),
          ]
  return [...own, does('undo', v.undo), does('redo', v.redo), does('type a command', v.openCmd)].map((x) => ({
    ...x,
    onPick: () => ask(x.onPick),
  }))
}
const topOf = (p) => {
  const { v, at } = p,
    { title, over } = PANE[at],
    isBlock = at === 'block',
    b = blocksOf(v).find((x) => x.here)
  return h(
    Top,
    {
      title: title || (isBlock ? v.ed.name : v.song),
      word: isBlock && b.word,
      locked: isBlock && b.locked,
      list: listOf(p),
      power: isBlock && h(Power, { on: b.on, name: b.name, onClick: b.flip }),
      onClose: over && p.back,
      open: p.isListed,
      onOpen: p.setListed,
    },
    !p.waits &&
      !['new', 'songs'].includes(at) &&
      h(
        Fragment,
        null,
        h(Meter, { value: v.pct / 100, bar: false }),
        h(Button, { kind: 'main', onClick: v.matchAll }, v.matchLabel),
      ),
  )
}
const Middle = ({ children }) => h('main', { className: 'mk-middle' }, children)
const WHOLE = { chain: 'chain', readings: 'readings', daw: 'in your DAW' }
const WAYS = {
  /** The chain is the way through: from your vocal, block by block, to the mix. */
  path: (p) =>
    h(
      Fragment,
      null,
      topOf(p),
      h(
        Middle,
        null,
        WHOLE[p.at] &&
          h(Words, {
            name: 'The mix',
            items: Object.entries(WHOLE).map(([k, label]) => ({ label, on: p.at === k, onPick: () => p.go(k) })),
          }),
        PANE[p.at].draw(p),
      ),
      h(Path, { label: 'The chain', words: pathOf(p) }),
      h(Deck, deckOf(p)),
      h(Last, p),
    ),
  /** A word for every pane. */
  words: (p) =>
    h(
      Fragment,
      null,
      topOf(p),
      h(Middle, null, PANE[p.at].draw(p)),
      h(Deck, deckOf(p)),
      h(Path, {
        label: 'Panes',
        words: ['vocal', 'chain', 'block', 'readings', 'song', 'daw'].map((k) => ({
          name: k === 'daw' ? 'DAW' : k,
          here: p.at === k,
          waits: p.waits && k !== 'vocal',
          onPick: () => p.go(k),
        })),
      }),
      h(Last, p),
    ),
  /** One long page, where a block opens in its place in the chain. */
  page: (p) => {
    const isOver = PANE[p.at].over
    return h(
      Fragment,
      null,
      topOf(isOver ? p : { ...p, at: 'chain' }),
      isOver ? h(Middle, null, PANE[p.at].draw(p)) : h(Long, p),
      h(Deck, deckOf(p)),
      h(Last, p),
    )
  },
}
/** Every pane under the one before. Going to one scrolls there. */
function Long(p) {
  const { v, at, go, add, waits } = p,
    box = useRef(null),
    open = at === 'block' && h(OpenBlock, { key: v.ed.name, flows: true, ...CONTENT.editor.props(v) }),
    toggle = (b) => {
      b.pick()
      go(open && b.here ? 'chain' : 'block')
    },
    part = (k, pane) =>
      h('section', { key: k, className: 'is-' + k }, h('h2', { className: 'mk-label is-you' }, WHOLE[k] || k), pane)
  useLayoutEffect(() => {
    const to = box.current.querySelector(open ? '.mk-step.is-chosen' : '.is-' + at)
    box.current.scrollTop += to.getBoundingClientRect().top - box.current.getBoundingClientRect().top - (open ? GAP : 0)
  }, [at, v.ed.name])
  return h(
    'main',
    { ref: box, className: 'mk-middle mk-middle--long' },
    part('vocal', PANE.vocal.draw(p)),
    !waits && part('chain', h(Steps, { steps: stepsOf(v, toggle, open), open, onAdd: () => add() })),
    !waits && part('readings', PANE.readings.draw(p)),
    !waits && part('daw', PANE.daw.draw(p)),
  )
}

/** meek on a phone, on a made-up song. `way` is how you get around, `place` is what it opens with, and `size` makes a small
 * one of [width, height] for a picture. `safe` is what the phone keeps for itself: [top, side, bottom]. */
function Phone({ way = PICK, size, safe, ...start }) {
  const p = usePhone({ keeps: !size, ...start }),
    { v, app } = p,
    now = app.look,
    room = useWindow()
  return h(
    Look,
    {
      theme: colorsOf(now),
      faces: [now.titles, now.text],
      scan: now.scan,
      dither: now.dither,
      dots: now.cell,
      className: cx('mk-phone', 'mk-phone--' + way, !size && 'mk-phone--whole'),
      style: {
        ...(size ? { width: size[0], height: size[1] } : room),
        ...(safe && { '--safe-top': safe[0] + 'px', '--safe-side': safe[1] + 'px', '--safe-bottom': safe[2] + 'px' }),
      },
      tabIndex: 0,
      onKeyDown: (e) => {
        if (v.cmdOpen) return
        if (e.key === 'Escape') p.setListed(false)
        p.ask(() => v.keys(e))
      },
      onPointerDownCapture: (e) => e.target.closest('.mk-last') || p.hush(),
      innerRef: v.root,
    },
    h('div', { className: cx('mk-phone__page', v.cmdOpen && 'is-typing') }, WAYS[way](p)),
    v.flash && h(Flash, { jp: v.vjp, text: v.flashText }),
  )
}
Object.assign(window.Meek, {
  Phone,
  Top,
  Step,
  Steps,
  OpenBlock,
  InHand,
  Path,
  Deck,
  usePhone,
  topOf,
  stepsOf,
  pathOf,
  deckOf,
})
