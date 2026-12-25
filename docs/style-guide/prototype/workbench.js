/* ---------- the whole program, put together from the parts ---------- */
class Host {
  setState(x) {
    this.state = { ...this.state, ...(typeof x === 'function' ? x(this.state) : x) }
    this.changed?.()
  }
}
/** A running copy of meek on a made-up song. Returns what the screen shows, and the app itself for `app.run('match')`. */
function useMeek(start = {}) {
  const [, again] = useState(0),
    box = useRef(null)
  if (!box.current) {
    const { Component } = makeApp(
      Host,
      { alone: 1, all: !start.layout && !start.panes, ...start, look: start.look || {} },
      { simple: 0.94, serial: 1, parallel: 0.979, vintage: 0.967 },
    )
    class Live extends Component {
      cv(id, paint) {
        return { paint, raw: id.startsWith('lamps'), small: id.startsWith('st') }
      }
      draw() {}
    }
    box.current = new Live()
  }
  const app = box.current
  useEffect(() => {
    app.root ||= document.body
    app.changed = () => again((n) => n + 1)
    app.componentDidMount()
    return () => {
      app.changed = null
      app.componentWillUnmount()
    }
  }, [])
  /* until someone picks a theme here, follow the page's */
  useEffect(() => {
    if (start.look?.scheme) return
    let last = null
    const follow = () => {
      const k = document.documentElement.dataset.theme
      if (k !== last && SCHEMES[k]) app.setState({ look: { ...app.state.look, scheme: k } })
      last = k
    }
    follow()
    return onTheme(follow)
  }, [])
  return [app.renderVals(), app]
}
const slotOf = (g) => g && { id: g.slot, hot: g.hot !== 'transparent', onOpen: g.open }
const blockOf = (b) => ({
  id: b.id,
  name: b.name,
  jp: b.jp,
  value: b.sum,
  word: b.word,
  on: b.on,
  chosen: b.here,
  locked: !!b.locked,
  dragging: b.carried,
  paint: b.ref.paint,
  label: b.aria,
  slot: slotOf(b.gap),
  onPick: b.pick,
  onPower: b.flip,
  onGrab: b.grab,
  ...(b.many
    ? {
        lanes: b.lanes.map((l) => ({
          level: l.level,
          onLevel: l.grab,
          blocks: l.items.map(blockOf),
          end: slotOf(l.end),
        })),
      }
    : {}),
})
const wordOf = (o) => ({ label: o.label, on: !!o.on, onPick: o.go })
/** What each kind of pane shows, from what `useMeek` returns. Use it to put one live part on a page of its own. */
const CONTENT = {
  chain: (v) => h(Chain, CONTENT.chain.props(v)),
  pipe: (v) =>
    h(Pipe, {
      words: v.words.map((w) => ({
        mark: w.sep,
        name: w.name,
        note: w.note,
        chosen: w.here,
        on: w.live,
        onPick: w.pick,
        slot: slotOf(w),
      })),
    }),
  editor: (v) => h(Editor, CONTENT.editor.props(v)),
  readings: (v) => h(Readings, CONTENT.readings.props(v)),
  routes: (v) =>
    h(Rows, {
      rows: v.routes.map((r) => ({ name: r.name, about: r.line, value: r.score, title: r.about, onPick: r.go })),
    }),
  song: (v) => h(Song, CONTENT.song.props(v)),
  review: (v) =>
    h(
      'div',
      { className: 'mk-review' },
      h(
        'div',
        { className: 'mk-review__head' },
        h('span', null, 'best first, one block at a time'),
        h(Button, { kind: 'main', onClick: v.takeAll }, 'take all'),
      ),
      h(
        'div',
        { className: 'mk-review__list' },
        v.agreed &&
          h('p', { className: 'is-dim' }, 'Nothing left to suggest. Change something, or ask for a closer match.'),
        v.hunks.map((s) =>
          h(Suggestion, {
            key: s.id,
            name: s.name,
            jp: s.jp,
            tag: s.tag,
            gain: s.gain,
            chosen: s.ring !== 'transparent',
            lines: s.lines,
            onPick: s.pick,
            onTake: s.take,
            onKeep: s.keep,
          }),
        ),
      ),
    ),
  log: (v) =>
    h(Log, {
      lines: v.log.map((z) => ({ text: z.text, kind: { '!': 'wrong', '': 'result' }[z.mark] || 'command' })),
      value: v.typing,
      onChange: v.typeLine,
      onKey: v.lineKey,
      onSend: v.send,
    }),
  patch: (v) =>
    h(
      'div',
      { className: 'mk-column' },
      h(Listing, { lines: v.patch.map((z) => ({ mark: z.m, name: z.name, text: z.text })) }),
      btn({ className: 'mk-column__foot', onClick: v.copyPatch }, 'copy as text'),
    ),
  source: (v) =>
    h(Listing, {
      tone: 'original',
      first: '10.5ch',
      lines: v.source.map((z) => ({ mark: z.m, name: z.name, text: z.text })),
    }),
  daw: (v) =>
    h(
      'div',
      { className: 'mk-column' },
      h('div', { className: 'mk-column__head' }, h(Words, { name: 'Your DAW', items: v.daws.map(wordOf) })),
      h('div', { className: 'mk-column__line' }, h('span', { className: 'is-you' }, v.selName), ' is ', v.dawName),
      h(Pairs, { rows: v.daw }),
    ),
  house: (v) =>
    h(
      'div',
      { className: 'mk-house' },
      h('p', { className: 'is-dim' }, 'What you end up changing, song by song'),
      h(Heat, {
        cols: v.house.cols.map((c) => c.label),
        rows: v.house.rows.map((r) => ({ name: r.name, cells: r.cells.map((z) => FILLS.indexOf(z.fill)) })),
      }),
    ),
  takes: (v) =>
    h(
      'div',
      { className: 'mk-takes' },
      h(Picture, { paint: v.takesRef.paint, label: 'How close each take got' }),
      h(Rows, {
        tight: true,
        rows: v.takes.map((t) => ({
          name: 'take ' + t.n,
          about: t.note,
          value: t.score,
          title: 'Go back to this take',
          onPick: t.go,
        })),
      }),
    ),
  blocks: (v) =>
    h(
      'div',
      { className: 'mk-shelf' },
      v.blocks.map((b) =>
        h(BlockTile, {
          key: b.name,
          name: b.name,
          title: b.title,
          jp: b.jp,
          about: b.about,
          count: b.count,
          paint: b.ref.paint,
          onAdd: b.add,
        }),
      ),
    ),
  color: (v, app) => {
    const s = app.state,
      on = v.five.find((q) => q.on)
    return h(
      'div',
      { className: 'mk-room' },
      themes(v, 112),
      h(
        'div',
        { className: 'mk-room__own' },
        h(
          'div',
          { className: 'mk-room__five', role: 'group', 'aria-label': 'Your own colors' },
          v.five.map((q) =>
            h(ColorRow, {
              key: q.label,
              label: q.label,
              color: q.color,
              text: q.hex,
              note: q.note,
              dim: q.dim,
              alike: q.note === 'alike',
              chosen: q.on,
              onPick: q.pick,
              onType: q.typed,
              onDone: q.done,
              onFix: q.fix,
            }),
          ),
        ),
        h(Lamps, { name: on.label, color: app.tone(), onPick: (c) => app.tint(c) }),
      ),
      h(
        'div',
        { className: 'mk-room__line' },
        h('input', { readOnly: true, value: v.themeLine, 'aria-label': 'This theme as one line' }),
        h(Button, { onClick: v.copyTheme }, 'copy theme'),
      ),
    )
  },
  type: (v) =>
    h(
      'div',
      { className: 'mk-room mk-room--type' },
      faces(v, 'minmax(100px, 1fr)', 'auto-fill'),
      h(
        'div',
        { className: 'mk-room__grid' },
        h('span', { className: 'is-dim' }, 'titles'),
        h(
          'div',
          null,
          h(Select, {
            label: 'Face for titles',
            options: v.titleFaces,
            value: v.titlesNow,
            onPick: (k) => v.setTitles({ target: { value: k } }),
          }),
        ),
        h('span', { className: 'is-dim' }, 'text'),
        h(
          'div',
          null,
          h(Select, {
            label: 'Face for text',
            options: v.textFaces,
            value: v.textNow,
            onPick: (k) => v.setText({ target: { value: k } }),
          }),
        ),
        texture(v),
      ),
    ),
}
const themes = (v, wide) =>
  h(
    'div',
    {
      className: 'mk-themes',
      role: 'group',
      'aria-label': 'Themes',
      style: { gridTemplateColumns: wide ? `repeat(auto-fill, minmax(${wide}px, 1fr))` : 'repeat(3, 1fr)' },
    },
    v.themes.map((o) =>
      h(ThemeTile, {
        key: o.name,
        name: o.name,
        mood: o.mood,
        colors: { bg: o.b, ink: o.i, line: o.l, bar: o.f, you: o.y, orig: o.o },
        chosen: o.on,
        onPick: o.go,
        onOver: o.over,
        onOut: o.out,
      }),
    ),
  )
const faces = (v, size, count) =>
  h(
    'div',
    {
      className: 'mk-faces',
      role: 'group',
      'aria-label': 'Pairs of faces',
      style: { gridTemplateColumns: `repeat(${count}, ${size})` },
    },
    v.pairs.map((o) =>
      h(TypeTile, {
        key: o.name,
        name: o.name,
        mood: o.about,
        chosen: o.on,
        onPick: o.go,
        onOver: o.over,
        onOut: o.out,
      }),
    ),
  )
const texture = (v) =>
  h(
    Fragment,
    null,
    h('span', { className: 'is-dim' }, 'dither'),
    h('div', null, h(Words, { name: 'dither', items: v.dithers.map(wordOf) })),
    h('span', { className: 'is-dim' }, 'dots'),
    h(
      'div',
      null,
      h(Words, { name: 'dots', pad: 5, items: v.dots.map(wordOf) }),
      h('span', { className: 'mk-room__also' }, 'scan lines'),
      h(Words, { name: 'scan lines', pad: 5, items: v.scans.map(wordOf) }),
    ),
  )
CONTENT.chain.props = (v) => ({
  blocks: v.chain.map(blockOf),
  end: slotOf(v.end),
  sends: v.sends.map(blockOf),
  sendEnd: slotOf(v.sendEnd),
  fader: blockOf(v.fader),
})
CONTENT.readings.props = (v) => ({
  off: v.still,
  rows: v.readings.map((r) => ({
    label: r.label,
    unit: r.unit,
    yours: r.yours,
    theirs: r.theirs,
    lean: r.lean,
    none: r.none,
    ok: r.ok,
    quiet: r.quiet,
    fix: r.needs ? r.fix : null,
    onFix: r.add,
  })),
})
CONTENT.song.props = (v) => ({
  paint: v.songRef.paint,
  head: part(v.head),
  parts: v.sections.map((z) => ({
    name: z.name,
    from: part(z.left),
    to: part(z.left) + part(z.width),
    chosen: z.here,
    onPick: z.pick,
  })),
  lifts: v.lifts.map((z) => ({
    name: z.aria,
    label: z.label,
    from: part(z.left),
    to: part(z.left) + part(z.width),
    y: part(z.top),
    onGrab: z.grab,
  })),
  onSeek: v.seek,
})
const knobOf = (k) => ({
  label: k.label,
  name: k.aria.replace(' ' + k.label, ''),
  value: k.u,
  text: k.value,
  target: k.want01,
  targetText: k.target.replace('→ ', ''),
  note: k.unit,
  onGrab: k.grab,
  onTake: k.take,
  onKey: k.key,
  onWheel: k.wheel,
  onType: k.type,
  onNote: k.swap,
  onStep: k.step,
})
CONTENT.editor.props = (v) => {
  const e = v.ed,
    act = (label, onPick, accent) => ({ label, onPick, accent })
  return {
    plot: {
      paint: e.ref.paint,
      label: e.alt,
      legend: ['original', 'you', e.third],
      axis: e.axis.map((a) => ({ at: part(a.left), label: a.label })),
      points: e.nodes.map((n) => ({
        n: n.n,
        x: part(n.left),
        y: part(n.top),
        on: n.on,
        chosen: n.here,
        label: n.aria,
        onGrab: n.grab,
        onWheel: n.wheel,
        onKey: n.key,
      })),
      levels: e.marks.map((m) => ({ y: part(m.top), label: m.label, onGrab: m.grab })),
      times: e.sides.map((m) => ({ x: part(m.left), label: m.label, knob: m.k, onGrab: m.grab })),
      onAdd: e.dbl,
    },
    info: v.framed && {
      name: e.name,
      jp: e.jp,
      title: e.title,
      about: e.about,
      actions: [
        act('match', e.match, 1),
        act(e.lockLabel, e.lock),
        act(e.onLabel, e.flip),
        ...(e.canSplit ? [act('parallel', e.beside)] : []),
        ...(e.moves ? [act('copy', e.twin), act('remove', e.drop)] : []),
      ],
    },
    styles: e.hasStyles ? e.styles.map((o) => ({ label: o.label, on: o.on, onPick: o.pick })) : null,
    knobs: e.knobs.map(knobOf),
    dials: e.dials?.map(knobOf),
    addBand: e.isEq ? e.more.map((o) => ({ label: o.label, onPick: o.go })) : null,
    bands: e.isEq
      ? e.bands.map((q) => ({
          n: q.n,
          type: q.type,
          types: q.types,
          on: q.on,
          chosen: q.here,
          freq: q.f.text,
          gain: q.g.text,
          q: q.q.text,
          dynamic: q.dyn === 'dynamic',
          onPick: q.pick,
          onType: (t) => q.setType({ target: { value: t } }),
          onDrop: q.drop,
          onPower: q.flip,
          onDynamic: q.setDyn,
          grabFreq: q.f.grab,
          grabGain: q.g.grab,
          grabQ: q.q.grab,
        }))
      : null,
  }
}
/** The strip along the top: the song, the clock, the layouts and the look. */
function Header({ song, children }) {
  return h(
    'header',
    { className: 'mk-header' },
    h(Logo),
    h('span', null, song),
    children,
  )
}
/** The strip under it: what to match, how closely, what you hear, and how close you are. */
function Toolbar({ children }) {
  return h('div', { className: 'mk-toolbar' }, children)
}
const Pips = ({ items }) =>
  h(
    'span',
    { className: 'mk-pips', role: 'group', 'aria-label': 'Blocks in the chain' },
    items.map((z) =>
      btn(
        {
          key: z.name,
          title: z.name,
          'aria-label': 'Open ' + z.name,
          className: cx(z.here && 'is-chosen', !z.on && 'is-off'),
          onClick: z.pick,
        },
        h('span'),
      ),
    ),
  )

/** meek itself, running on a made-up song. `layout`, `route`, `sel` and `look` say how it opens. */
function Workbench({ layout = 'bench', route = 'serial', sel = 1, run, look, height = '100vh', style }) {
  const [v, app] = useMeek({ layout, route, sel, run, look }),
    now = app.look,
    bare = !v.framed
  return h(
    Look,
    {
      theme: colorsOf(now),
      faces: [now.titles, now.text],
      scan: now.scan,
      dither: now.dither,
      dots: now.cell,
      className: 'mk-workbench',
      style: { height, ...style },
      tabIndex: 0,
      onKeyDown: v.keys,
      innerRef: v.root,
    },
    h(
      Header,
      { song: v.song },
      h(Stepper, {
        label: 'Tempo',
        less: 'Slower',
        more: 'Faster',
        value: v.bpm + ' bpm',
        onStep: (n) => (n < 0 ? v.slower() : v.faster()),
        onType: v.typeBpm,
      }),
      h(
        'span',
        { className: 'mk-transport' },
        h(Button, { kind: 'chosen', wide: 58, onClick: v.play }, v.playLabel),
        h('span', null, v.clock),
      ),
      v.roam && h(Pips, { items: v.pips }),
      h('span', { className: 'mk-rest' }),
      h(Words, { name: 'Layout', pad: 8, items: v.layouts.map(wordOf) }),
      h(Button, { label: 'Look: ' + v.lookName, 'aria-expanded': v.looksOpen, onClick: v.openLooks }, v.lookName),
    ),
    h(
      Toolbar,
      null,
      h(Words, { label: 'part', items: v.parts.map(wordOf) }),
      h(Words, { label: 'match', items: v.cares.map(wordOf) }),
      h(Words, { label: 'how close', items: v.nears.map(wordOf) }),
      h(Words, { label: 'hear', items: v.ears.map(wordOf) }),
      h(
        'div',
        { className: 'mk-toolbar__end' },
        h(Meter, { value: v.pct / 100 }),
        h(Button, { kind: 'main', wide: 76, onClick: v.matchAll }, v.matchLabel),
      ),
    ),
    h(Layout, { rows: v.rows, pad: v.pad }, (p) =>
      h(
        Pane,
        {
          title: p.title,
          kind: p.type,
          kinds: p.kinds,
          bare,
          flex: p.flex,
          onKind: (t) => p.set({ target: { value: t } }),
          onRight: p.right,
          onDown: p.down,
          onClose: p.close,
        },
        CONTENT[p.type](v, app),
      ),
    ),
    h(CommandLine, {
      last: v.last,
      wrong: v.lastColor === 'var(--you)',
      open: v.cmdOpen,
      value: v.cmd,
      hints: v.hints.map((z) => ({ label: z.t, about: z.about, on: z.on, onPick: z.go })),
      keys: v.keysOn.map((z) => ({ k: z.k, label: z.label, onClick: z.go })),
      onOpen: v.openCmd,
      onChange: v.typed,
      onKey: v.cmdKey,
      inputRef: v.prompt,
    }),
    v.menuOpen && h('div', { className: 'mk-behind', onClick: v.closeMenu }),
    v.menuOpen &&
      h(Menu, {
        className: 'mk-pop',
        style: { left: v.menuX, top: v.menuY, width: '48ch' },
        role: 'menu',
        label: 'Add a block',
        first: '8ch',
        row: 28,
        items: v.choices.map((z) => ({ label: z.name, jp: z.jp, about: z.about, accent: true, onPick: z.go })),
      }),
    v.looksOpen && h('div', { className: 'mk-behind', onClick: v.openLooks }),
    v.looksOpen &&
      h(
        'div',
        { className: 'mk-menu mk-pop mk-looks', role: 'dialog', 'aria-label': 'Look' },
        themes(v),
        faces(v, '1fr', 3),
        h('div', { className: 'mk-room__grid' }, texture(v)),
        h(Button, { onClick: v.ownLook }, 'make your own'),
      ),
    v.flash && h(Flash, { jp: v.vjp, text: v.flashText }),
  )
}

window.Meek = {
  Look,
  Picture,
  Screen,
  Workbench,
  Layout,
  LayoutMap,
  Header,
  Toolbar,
  Pane,
  Menu,
  CommandLine,
  KeyHint,
  Flash,
  Button,
  Words,
  Stepper,
  Select,
  Chain,
  Block,
  Split,
  MiniBlock,
  Slot,
  Pipe,
  BlockTile,
  Editor,
  Plot,
  BlockInfo,
  Knob,
  Band,
  Readings,
  Meter,
  Suggestion,
  Rows,
  Listing,
  Pairs,
  Heat,
  Song,
  Log,
  ThemeTile,
  TypeTile,
  ColorRow,
  Lamps,
  Jp,
  Icon,
  useMeek,
  content: CONTENT,
  LAYOUTS,
  PANES,
  THEMES,
  SCHEMES,
  PAIRS,
  FACES,
  BLOCKS,
  make,
  band,
  theme,
  contrast,
  apart,
  readable,
  toHsl,
  fromHsl,
  paint: { tone: paintTone, words: paintWords, time: paintTime, song: paintSong, stamp: paintStamp, takes: paintTakes },
}
