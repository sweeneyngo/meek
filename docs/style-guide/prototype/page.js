/* The guide as one page, with every component working.
 * `index.html?screen=review` shows the whole program in that layout instead, `?screen=phone` on a phone, and
 * `?phones=path` the phones of one picture side by side. */
const SCREENS = {
  bench: { route: 'serial' },
  focus: { route: 'vintage', sel: 2 },
  review: { route: 'parallel', sel: 0 },
  console: {
    route: 'simple',
    run: [
      'vocal | eq | fet 4:1 | opto 2:1 | deess > plate 1.4s > 1/4',
      'match',
      'add drive after deess',
      'comp.1 ratio 3',
      'lock comp.1',
      'match',
    ],
  },
  library: { route: 'simple' },
  look: { route: 'serial' },
}

/* The phones side by side in each picture of `../pictures/phone-*`: what is under one, then how it opens. */
const STEPS = [
  ['adding a vocal', { place: 'vocal', vocal: 'none' }],
  ['the chain', { place: 'chain' }],
  ['one block', { place: 'block' }],
  ['the readings', { place: 'readings' }],
  ['the song', { place: 'song' }],
]
const bare_ = { safe: [0, 0, 0] }
const PHONES = {
  path: STEPS,
  words: STEPS,
  page: STEPS,
  mix: [
    ['a longer chain, with two lanes', { place: 'chain', route: 'parallel' }],
    ['the readings after a match', { place: 'readings', run: ['match'] }],
    ['the same chain in your DAW', { place: 'daw', run: ['match'] }],
  ],
  block: [
    ['an EQ, with band 2 in hand', { place: 'block', sel: 0, band: 1, run: ['match'] }],
    ['a reverb, beside the voice', { place: 'block', run: ['verb'] }],
    ['what can be done with a block', { place: 'block', open: true }],
  ],
  add: [
    ['a file without a voice', { place: 'vocal', vocal: 'wrong' }],
    ['a new song', { place: 'new' }],
    ['songs to open', { place: 'songs' }],
    ['a new block', { place: 'add' }],
  ],
  small: [
    ['412 by 915', { place: 'block', size: [412, 915], ...bare_ }],
    ['375 by 635: with the bars of the browser', { place: 'block', size: [375, 635], ...bare_ }],
    ['320 by 568', { place: 'block', size: [320, 568], ...bare_ }],
    ['320 by 454: the least', { place: 'block', size: [320, 454], ...bare_ }],
  ],
  lying: [['812 by 375', { place: 'block', size: [812, 375], safe: [0, 44, 21] }]],
  typing: [
    ['a value', { place: 'block', type: 'comp threshold -14.0db', keys: 335 }],
    ['a command', { place: 'block', type: 'comp ', keys: 335 }],
  ],
}
/** A phone with what it keeps for itself: the notch, the bar along the bottom, and its keyboard, `keys` high. */
const Held = ({ about, size: [wide, high] = [375, 812], safe = [44, 0, 34], keys = 0, ...start }) =>
  h(
    'figure',
    null,
    h(
      'div',
      { className: 'guide-phone', style: { width: wide + 4 } },
      h(Phone, { size: [wide, high - keys], safe: keys ? [safe[0], safe[1], 0] : safe, ...start }),
      keys > 0 && h('div', { className: 'guide-phone__keys', style: { height: keys } }, "the phone's own keyboard"),
      safe[0] > 0 && h('i', { className: 'guide-phone__notch' }),
      safe[2] > 0 && h('i', { className: 'guide-phone__bar' }),
    ),
    h('figcaption', null, about),
  )
const Row = ({ name }) =>
  h(
    Look,
    { className: 'mk-card guide-phones' },
    PHONES[name].map(([about, start]) => h(Held, { key: about, about, way: WAYS[name] ? name : PICK, ...start })),
  )

/** Sets the page's own colors and faces. Everything without a `Look` of its own follows them. */
function dress(name, pair) {
  const root = document.documentElement
  for (const [k, v] of Object.entries({ ...colorVars(SCHEMES[name]), ...faceVars(PAIRS[pair]) }))
    root.style.setProperty(k, v)
  root.dataset.theme = name
}

const Section = ({ name, about, children }) =>
  h(
    'section',
    { id: 'group-' + name },
    h('h2', { className: 'mk-label' }, name),
    about && h('p', { className: 'is-dim' }, about),
    children,
  )

const eq = make('eq', {}, { bands: [band('lowcut', 90), band('bell', 420, -5), band('highshelf', 9000, 5, 0.7)] })
/** The same small pane in every theme: a title, a knob with a target, a picture and the score. */
const InTheme = ({ name }) =>
  h(
    Look,
    { theme: name },
    h(
      Pane,
      { title: name, height: 152 },
      h(
        'div',
        { className: 'guide-theme' },
        h(Knob, { label: 'ratio', value: 0.46, text: '4.0:1', target: 0.38, targetText: '3.1:1' }),
        h(
          'div',
          null,
          h(Picture, { small: true, label: 'An EQ curve', paint: (s) => paintStamp(s, eq, null, 128) }),
          h(Meter, { value: 0.54, bar: false }),
        ),
      ),
    ),
  )
/** The characters weak faces get wrong, in every pair. */
const InFaces = ({ name }) =>
  h(
    Look,
    { faces: name },
    h(
      Pane,
      { title: name, height: 128 },
      h(
        'div',
        { className: 'guide-faces' },
        [
          ['threshold', '-24.6 dB'],
          ['ratio', '4.0:1'],
          ['pre-delay', '1/64'],
          ['0 8 B 1 l I', '3.20 kHz'],
        ].map(([k, v]) => h('div', { key: k }, h('span', { className: 'is-dim' }, k), h('span', null, v))),
      ),
    ),
  )

function Example({ name, about, bare, draw }) {
  const made = useState(draw)[0]
  const it = typeof made === 'function' ? h(made) : made
  return h(
    'article',
    { id: name },
    h('h3', null, h('span', { className: 'mk-label is-you' }, name), ' ', h('span', { className: 'is-dim' }, about)),
    h('div', { className: 'guide-stage' }, bare ? it : h(Look, { className: 'mk-card' }, it)),
  )
}

function Guide() {
  const [theme, setTheme] = useState('signal'),
    [pair, setPair] = useState('pixel'),
    [screen, setScreen] = useState('bench'),
    [way, setWay] = useState(PICK)
  useLayoutEffect(() => dress(theme, pair), [theme, pair])
  const goTo = (name) => document.getElementById('group-' + name).scrollIntoView()
  return h(
    Look,
    { className: 'guide' },
    h(
      'header',
      null,
      h(Logo),
      'style guide',
      h('span', { className: 'mk-rest' }),
      h(Select, { label: 'Theme', options: Object.keys(SCHEMES), value: theme, onPick: setTheme }),
      h(Select, { label: 'Faces', options: Object.keys(PAIRS), value: pair, onPick: setPair }),
    ),
    h(Words, { name: 'Go to', items: ['Screens', 'Phone', 'Themes', 'Faces', ...Object.keys(EXAMPLES)], onPick: goTo }),
    h(
      Section,
      {
        name: 'Screens',
        about:
          'The whole program on a made-up song, without sound. Everything works: turn, drag, type, press m to match.',
      },
      h(
        'div',
        { className: 'guide-row' },
        h(Words, { name: 'Layout', items: Object.keys(SCREENS), value: screen, onPick: setScreen }),
        h('a', { href: '?screen=' + screen }, 'full window'),
      ),
      h(
        'div',
        { className: 'guide-screen' },
        h(Workbench, { key: screen, layout: screen, height: 773, ...SCREENS[screen] }),
      ),
    ),
    h(
      Section,
      {
        name: 'Phone',
        about: `One pane at a time, and three ways to get from one to the next. The pick is "${PICK}".`,
      },
      h(
        'div',
        { className: 'guide-row' },
        h(Words, { name: 'Way', items: Object.keys(WAYS), value: way, onPick: setWay }),
        h('a', { href: '?screen=phone&way=' + way }, 'full window'),
      ),
      h('div', { className: 'guide-screen' }, h(Phone, { key: way, way, size: [375, 667] })),
    ),
    h(
      Section,
      { name: 'Themes' },
      h(
        'div',
        { className: 'guide-grid' },
        Object.keys(SCHEMES).map((name) => h(InTheme, { key: name, name })),
      ),
    ),
    h(
      Section,
      { name: 'Faces' },
      h(
        'div',
        { className: 'guide-grid' },
        Object.keys(PAIRS).map((name) => h(InFaces, { key: name, name })),
      ),
    ),
    Object.entries(EXAMPLES).map(([group, parts]) =>
      h(
        Section,
        { key: group, name: group },
        h(
          'div',
          { className: 'guide-parts' },
          Object.entries(parts).map(([name, part]) => h(Example, { key: name, name, ...part })),
        ),
      ),
    ),
  )
}

/** What the address asks for. `?screen=phone` also takes a theme, a pair, a place and a command to begin with. */
function Asked({ screen, phones, theme, pair, run, ...start }) {
  if (PHONES[phones]) return h(Row, { name: phones })
  if (SCREENS[screen]) return h(Workbench, { layout: screen, ...SCREENS[screen] })
  if (screen !== 'phone') return h(Guide)
  return h(Phone, { ...start, run: run?.split(','), look: { ...(theme && { scheme: theme }), pair } })
}
ReactDOM.createRoot(document.getElementById('root')).render(
  h(Asked, Object.fromEntries(new URLSearchParams(location.search))),
)
