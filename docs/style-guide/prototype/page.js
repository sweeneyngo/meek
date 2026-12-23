/* The guide as one page, with every component working.
 * `index.html?screen=review` shows the whole program in that layout instead. */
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
      { title: name, height: 146 },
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
    [screen, setScreen] = useState('bench')
  useLayoutEffect(() => dress(theme, pair), [theme, pair])
  const goTo = (name) => document.getElementById('group-' + name).scrollIntoView()
  return h(
    Look,
    { className: 'guide' },
    h(
      'header',
      null,
      h('strong', { className: 'mk-logo' }, 'meek'),
      'style guide',
      h('span', { className: 'mk-rest' }),
      h(Select, { label: 'Theme', options: Object.keys(SCHEMES), value: theme, onPick: setTheme }),
      h(Select, { label: 'Faces', options: Object.keys(PAIRS), value: pair, onPick: setPair }),
    ),
    h(Words, { name: 'Go to', items: ['Screens', 'Themes', 'Faces', ...Object.keys(EXAMPLES)], onPick: goTo }),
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

const wanted = new URLSearchParams(location.search).get('screen')
ReactDOM.createRoot(document.getElementById('root')).render(
  SCREENS[wanted] ? h(Workbench, { layout: wanted, ...SCREENS[wanted] }) : h(Guide),
)
