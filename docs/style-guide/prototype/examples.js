/* One live example per component. draw() returns an element, or a component when it keeps something in mind.
 * bare: it brings a Look of its own. */
/** Two of a part side by side, each on a phone of its own. */
const onPhones = (height, ...parts) =>
  h(
    'div',
    { className: 'guide-two' },
    parts.map((part, i) =>
      h('div', { key: i, className: 'mk-phone', style: { height } }, h('div', { className: 'mk-phone__page' }, part)),
    ),
  )
const inMiddle = (part) => h('div', { className: 'mk-middle' }, part)
const EXAMPLES = {
  Look: {
    Look: {
      about: 'Colors, faces and picture texture for everything inside.',
      draw() {
        const { Look, Pane, Knob, Meter, THEMES } = Meek
        const one = (theme, faces) =>
          h(
            Look,
            { key: theme, theme, faces },
            h(
              Pane,
              { title: 'comp.1', height: 162 },
              h(
                'div',
                { style: { display: 'flex', gap: 10, padding: 10 } },
                h(Knob, { label: 'ratio', value: 0.46, text: '4.0:1', target: 0.38, targetText: '3.1:1' }),
                h(Meter, { value: 0.54, bar: false }),
              ),
            ),
          )
        return h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 } },
          one('signal', 'pixel'),
          one('phosphor', 'terminal'),
          one('paper', 'cockpit'),
          one('cobalt', 'score'),
          one('amber', 'scanline'),
          one('ice', 'code'),
        )
      },
    },
    ThemeTile: {
      about: 'A theme, painted in its own colors. Press one to see it here.',
      bare: true,
      draw() {
        const { Look, ThemeTile, THEMES } = Meek
        function Demo() {
          const [now, pick] = React.useState('signal')
          return h(
            Look,
            { theme: now, className: 'mk-card' },
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 6 } },
              THEMES.map(([name, mood]) =>
                h(ThemeTile, { key: name, name, mood, chosen: now === name, onPick: () => pick(name) }),
              ),
            ),
          )
        }
        return h(Demo)
      },
    },
    TypeTile: {
      about: 'A pair of faces, shown on a title bar and a reading.',
      bare: true,
      draw() {
        const { Look, TypeTile, PAIRS } = Meek
        function Demo() {
          const [now, pick] = React.useState('pixel')
          return h(
            Look,
            { faces: now, className: 'mk-card' },
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10 } },
              Object.entries(PAIRS).map(([name, p]) =>
                h(TypeTile, { key: name, name, mood: p[2], chosen: now === name, onPick: () => pick(name) }),
              ),
            ),
          )
        }
        return h(Demo)
      },
    },
    ColorRow: {
      about: 'One color of a theme: pick it, type it, see if it can be read.',
      draw() {
        const { ColorRow, contrast, readable } = Meek
        function Demo() {
          const [c, set] = React.useState({ screen: '#0E0C0C', text: '#F1ECE6', you: '#FF4A14', original: '#1F5E78' }),
            [on, pick] = React.useState('you')
          return h(
            'div',
            { style: { maxWidth: 260 } },
            Object.entries(c).map(([label, color]) => {
              const n = contrast(color, c.screen)
              return h(ColorRow, {
                key: label,
                label,
                color,
                note: label === 'screen' ? '' : n.toFixed(1) + ':1',
                dim: label !== 'screen' && n < 4.5,
                chosen: on === label,
                onPick: () => pick(label),
                onFix: () => set({ ...c, [label]: readable(color, c.screen) }),
              })
            }),
          )
        }
        return Demo
      },
    },
    Lamps: {
      about: 'Pick a color from a board of small lamps.',
      draw() {
        const { Lamps, toHsl, fromHsl } = Meek
        function Demo() {
          const [c, set] = React.useState(toHsl('#FF4A14'))
          return h(
            'div',
            { style: { display: 'flex', gap: 12, alignItems: 'stretch', height: 150 } },
            h(
              'div',
              { style: { flex: '0 1 420px', display: 'flex' } },
              h(Lamps, { color: c, name: 'you', onPick: set }),
            ),
            h('div', { style: { width: 90, background: fromHsl(c) } }),
            h('span', null, fromHsl(c)),
          )
        }
        return Demo
      },
    },
    Picture: {
      about: 'A drawing made of square dots. Everything meek draws goes through this.',
      draw() {
        const { Picture, Look } = Meek
        const wave = (s) => {
          for (let x = 0; x < s.w; x++) {
            const y = s.h * (0.5 - 0.32 * Math.sin(x / 9) * Math.sin(x / 41))
            for (let j = Math.floor(y); j < s.h; j++) s.tone(x, j, 0.7 - 0.6 * ((j - y) / (s.h - y + 1)), 'you')
          }
          s.row(Math.round(s.h / 2), 'line', 2)
          s.line(
            Array.from({ length: s.w }, (_, x) => s.h * (0.5 - 0.36 * Math.sin(x / 9 + 0.3) * Math.sin(x / 41))),
            'original',
            1,
          )
        }
        return h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 } },
          ['bayer', 'dots', 'lines', 'noise'].map((dither) =>
            h(
              Look,
              { key: dither, dither },
              h(Picture, {
                paint: wave,
                label: 'A made-up wave, woven from ' + dither,
                style: { height: 110, border: 'var(--edge) solid var(--line)' },
              }),
              h('span', { className: 'is-dim' }, dither),
            ),
          ),
        )
      },
    },
  },
  Frames: {
    Pane: {
      about: 'A frame with a title bar. Everything on a screen lives in one.',
      draw() {
        const { Pane, PANES } = Meek
        function Demo() {
          const [kind, pick] = React.useState('readings'),
            none = () => {}
          return h(
            'div',
            { style: { display: 'flex', gap: 8 } },
            h(
              Pane,
              {
                title: PANES[kind],
                kind,
                kinds: Object.entries(PANES).map(([v, label]) => ({ v, label })),
                onKind: pick,
                onRight: none,
                onDown: none,
                onClose: none,
                height: 130,
                style: { flex: 1.6 },
              },
              h(
                'p',
                { className: 'is-dim', style: { margin: 10 } },
                'A pane that can become any other, open a neighbour, or close.',
              ),
            ),
            h(
              Pane,
              { title: 'song', height: 130, style: { flex: 1 } },
              h('p', { className: 'is-dim', style: { margin: 10 } }, 'A fixed one.'),
            ),
          )
        }
        return Demo
      },
    },
    Layout: {
      about: 'Rows of columns of panes, with edges you can drag.',
      draw() {
        const { Layout, Pane } = Meek
        const rows = [
          { flex: '0 0 60px', cols: [{ flex: 1, panes: [{ id: 'chain', flex: 1 }] }] },
          {
            flex: '1 1 0',
            cols: [
              { flex: 1.7, panes: [{ id: 'block', flex: 1 }] },
              {
                flex: 1,
                panes: [
                  { id: 'against the original', flex: 2 },
                  { id: 'routes', flex: 1 },
                ],
              },
            ],
          },
        ]
        return h(
          'div',
          { style: { display: 'flex', height: 220 } },
          h(Layout, { rows, pad: 0 }, (p) => h(Pane, { title: p.id, flex: p.flex })),
        )
      },
    },
    LayoutMap: {
      about: 'The six layouts, drawn small.',
      draw() {
        const { LayoutMap, LAYOUTS } = Meek
        return h(
          'div',
          {
            style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(214px, 1fr))', gap: '14px 16px' },
          },
          Object.keys(LAYOUTS).map((name) =>
            h('div', { key: name }, h('div', { className: 'mk-label is-you' }, name), h(LayoutMap, { name })),
          ),
        )
      },
    },
    Menu: {
      about: 'A boxed list. The heavy top edge says: pick one.',
      draw() {
        const { Menu, BLOCKS } = Meek
        function Demo() {
          const [style, pick] = React.useState('fet'),
            jp = { eq: '音色', comp: '圧縮', deess: '歯擦音', drive: '歪み', verb: '残響' }
          return h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' } },
            h(Menu, {
              label: 'Style',
              row: 25,
              items: ['vca', 'fet', 'opto', 'tube'].map((label) => ({
                label,
                on: style === label,
                onPick: () => pick(label),
              })),
            }),
            h(Menu, {
              label: 'What to do with this block',
              columns: 2,
              style: { width: 190 },
              items: [
                { label: 'match', accent: true },
                ...['lock', 'turn off', 'parallel', 'copy', 'remove'].map((label) => ({ label })),
              ],
            }),
            h(Menu, {
              label: 'Add a block',
              role: 'menu',
              first: '8ch',
              row: 28,
              style: { width: '46ch' },
              items: Object.keys(jp).map((k) => ({ label: k, jp: jp[k], about: BLOCKS[k].about, accent: true })),
            }),
          )
        }
        return Demo
      },
    },
    CommandLine: {
      about: 'The last line of the screen: what just happened, and where you type.',
      bare: true,
      draw() {
        const { CommandLine, Look, useMeek } = Meek
        function Demo() {
          const [v, app] = useMeek({ cmd: 'theme ' }),
            hints = v.hints.map((z) => ({ label: z.t, about: z.about, on: z.on, onPick: z.go }))
          return h(
            Look,
            { theme: Meek.SCHEMES[app.look.scheme], className: 'mk-card', style: { paddingTop: 250 } },
            h(CommandLine, {
              last: v.last,
              wrong: v.lastColor === 'var(--you)',
              open: v.cmdOpen,
              value: v.cmd,
              hints,
              keys: v.keysOn.slice(0, 5).map((z) => ({ k: z.k, label: z.label, onClick: z.go })),
              onOpen: v.openCmd,
              onChange: v.typed,
              onKey: v.cmdKey,
            }),
          )
        }
        return h(Demo)
      },
    },
    KeyHint: {
      about: 'A key and what it does.',
      draw() {
        const { KeyHint } = Meek
        return h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 10 } },
          [
            ['m', 'match'],
            ['a', 'original / you'],
            ['[ ]', 'block'],
            ['l', 'lock'],
            ['t', 'theme'],
            ['f', 'font'],
            ['/', 'command'],
          ].map(([k, label]) => h(KeyHint, { key: k, k, label })),
        )
      },
    },
    Flash: {
      about: 'The result of a match, across the whole screen for a second.',
      draw() {
        const { Flash, Button } = Meek
        function Demo() {
          const [on, set] = React.useState(true)
          return h(
            'div',
            { style: { position: 'relative', height: 268, display: 'grid', placeItems: 'center' } },
            h(
              Button,
              {
                onClick: () => {
                  set(true)
                  setTimeout(() => set(false), 1100)
                },
              },
              'show it again',
            ),
            on && h(Flash, { jp: '一致', text: '99 %' }),
          )
        }
        return Demo
      },
    },
  },
  'Small controls': {
    Button: {
      about: 'Four kinds. One main button on a screen.',
      draw() {
        const { Button } = Meek
        return h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 16 } },
          h(Button, { kind: 'main', wide: 76 }, 'match'),
          h(Button, { kind: 'chosen', wide: 58 }, 'play'),
          h(Button, null, 'copy theme'),
          h(Button, { kind: 'bare' }, 'keep mine'),
        )
      },
    },
    Words: {
      about: 'Words you pick between.',
      draw() {
        const { Words } = Meek
        function Demo() {
          const [near, a] = React.useState('close'),
            [care, b] = React.useState(['tone', 'dynamics', 'level'])
          return h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: '10px 32px' } },
            h(Words, { label: 'how close', items: ['loose', 'close', 'exact'], value: near, onPick: a }),
            h(Words, {
              label: 'match',
              items: ['tone', 'dynamics', 'space', 'level'],
              value: care,
              onPick: (k) => b(care.includes(k) ? care.filter((x) => x !== k) : [...care, k]),
            }),
          )
        }
        return Demo
      },
    },
    Stepper: {
      about: 'A number with one step down and one step up.',
      draw() {
        const { Stepper } = Meek
        function Demo() {
          const [n, set] = React.useState(128)
          return h(Stepper, {
            label: 'Tempo',
            less: 'Slower',
            more: 'Faster',
            value: n + ' bpm',
            onStep: (d) => set(n + d),
          })
        }
        return Demo
      },
    },
    Select: {
      about: 'A list that opens, for more than six choices.',
      draw() {
        const { Select, FACES } = Meek
        function Demo() {
          const [k, set] = React.useState('silkscreen')
          return h(Select, {
            label: 'Face for titles',
            options: Object.entries(FACES).map(([v, f]) => ({ v, label: f.name })),
            value: k,
            onPick: set,
          })
        }
        return Demo
      },
    },
    Meter: {
      about: 'How close you are to the original.',
      draw() {
        const { Meter } = Meek
        return h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 32 } },
          h(Meter, { value: 0.54 }),
          h(Meter, { value: 0.82 }),
          h(Meter, { value: 0.97 }),
        )
      },
    },
  },
  Chain: {
    Chain: {
      about: 'The whole signal path. Drag a block to move it, press + to add one.',
      draw() {
        const { Pane, Chain, content, useMeek } = Meek
        function Demo() {
          const [v, app] = useMeek({ route: 'simple' })
          React.useEffect(() => {
            if (v.menuOpen) app.add('comp', app.state.menu.slot)
          }) // here, + adds a compressor; in meek it opens the list of blocks
          return h(Pane, { title: 'chain', height: 168 }, h(Chain, content.chain.props(v)))
        }
        return Demo
      },
    },
    Block: {
      about: 'One step of the chain: name, picture, main setting.',
      draw() {
        const { Block, make, band, paint } = Meek
        const eq = make(
            'eq',
            {},
            { bands: [band('lowcut', 90), band('bell', 420, -5), band('highshelf', 9000, 5, 0.7)] },
          ),
          verb = make('verb', { send: -10 }),
          drive = make('drive', { drive: 9 }),
          echo = { ...make('echo', { send: -8, feedback: 55 }), on: false }
        const stamp = (b) => (s) => paint.stamp(s, b, null, 128)
        function Demo() {
          const [now, pick] = React.useState('verb'),
            [on, power] = React.useState({ eq: true, verb: true, drive: true, echo: false }),
            one = (name, jp, value, word, b, more) =>
              h(Block, {
                key: name,
                name,
                jp,
                value,
                word: on[name] ? word : 'off',
                on: on[name],
                chosen: now === name,
                paint: stamp({ ...b, on: on[name] }),
                onPick: () => pick(name),
                onPower: () => power({ ...on, [name]: !on[name] }),
                ...more,
              })
          return h(
            'div',
            { style: { display: 'flex', gap: 16, height: 124 } },
            one('eq', '音色', '3 bands', 'dull', eq),
            one('verb', '残響', '1.2 s', 'match', verb),
            one('drive', '歪み', 'tape 9', '', drive, { locked: true }),
            one('echo', '遅延', '1/4', 'different', echo),
          )
        }
        return Demo
      },
    },
    Split: {
      about: 'Two lanes side by side, each with its own level.',
      draw() {
        const { Pane, Chain, content, useMeek } = Meek
        function Demo() {
          const [v, app] = useMeek({ route: 'parallel' })
          React.useEffect(() => {
            if (v.menuOpen) app.add('comp', app.state.menu.slot)
          })
          return h(Pane, { title: 'chain', height: 168 }, h(Chain, content.chain.props(v)))
        }
        return Demo
      },
    },
    Pipe: {
      about: 'The chain as one line of text.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v, app] = useMeek({ route: 'simple' })
          React.useEffect(() => {
            if (v.menuOpen) app.add('comp', app.state.menu.slot)
          })
          return h(Pane, { title: 'pipe', height: 150 }, content.pipe(v))
        }
        return Demo
      },
    },
    BlockTile: {
      about: 'A kind of block on the shelf.',
      draw() {
        const { content, useMeek, BlockTile } = Meek
        function Demo() {
          const [v] = useMeek()
          return h(
            'div',
            {
              style: {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))',
                gridAutoRows: 148,
                gap: 10,
              },
            },
            v.blocks
              .slice(0, 4)
              .map((b) =>
                h(BlockTile, {
                  key: b.name,
                  name: b.name,
                  title: b.title,
                  jp: b.jp,
                  about: b.about,
                  count: b.count,
                  paint: b.ref.paint,
                }),
              ),
          )
        }
        return Demo
      },
    },
  },
  'One block': {
    Editor: {
      about: 'Everything about one block. This one is live.',
      draw() {
        const { Pane, Words, content, useMeek } = Meek
        function Demo() {
          const [v, app] = useMeek({ route: 'serial', sel: 1 })
          return h(
            'div',
            null,
            h(Words, { label: 'open', items: v.pips.map((p) => ({ label: p.name, on: p.here, onPick: p.pick })) }),
            h(Pane, { title: 'block', height: 450, style: { marginTop: 8 } }, content.editor(v)),
          )
        }
        return Demo
      },
    },
    Plot: {
      about: 'The big picture of a block, with points and flags to drag.',
      draw() {
        const { Plot, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({
            route: 'serial',
            sel: 4,
            run: ['eq.1 + bell 420 -5 q1', 'eq.1 + bell 3200 4 q1.1', 'eq.1'],
          })
          return h('div', { style: { display: 'flex', height: 250 } }, h(Plot, content.editor.props(v).plot))
        }
        return Demo
      },
    },
    BlockInfo: {
      about: 'What a block is, and what you can do with it.',
      draw() {
        const { BlockInfo } = Meek
        return h(
          'div',
          { style: { display: 'flex', height: 175 } },
          h(BlockInfo, {
            name: 'comp.1',
            jp: '圧縮',
            title: 'Compressor',
            about: 'peaks, evens out words',
            actions: [
              { label: 'match', accent: true },
              ...['lock', 'turn off', 'parallel', 'copy', 'remove'].map((label) => ({ label })),
            ],
          }),
        )
      },
    },
    Knob: {
      about: 'A dial with its value, and where meek would put it.',
      draw() {
        const { Knob } = Meek
        function Demo() {
          const [a, setA] = React.useState(0.71),
            [b, setB] = React.useState(0.48),
            db = (u) => (48 * (u - 1)).toFixed(1) + ' dB',
            ms = (u) => (0.1 * 1000 ** u).toFixed(1) + ' ms'
          return h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
            h(Knob, {
              label: 'threshold',
              value: a,
              text: db(a),
              target: 0.49,
              targetText: db(0.49),
              onTurn: setA,
              onTake: () => setA(0.49),
            }),
            h(Knob, {
              label: 'attack',
              value: b,
              text: ms(b),
              target: 0.42,
              targetText: ms(0.42),
              onTurn: setB,
              onTake: () => setB(0.42),
            }),
            h(Knob, { label: 'pre-delay', value: 0.64, text: '1/64', note: '= 29 ms' }),
            h(Knob, { label: 'mix', value: 1, text: '100 %' }),
          )
        }
        return Demo
      },
    },
    Band: {
      about: 'One band of an EQ. Drag a number sideways to change it.',
      draw() {
        const { Band, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({
            sel: 0,
            run: ['eq.1 + bell 420 -5 q1', 'eq.1 + bell 3200 4 q1.1', 'eq.1 + highshelf 9000 5 q0.7', 'eq.1'],
          })
          return h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 10 } },
            content.editor.props(v).bands?.map((b) => h(Band, { key: b.n, ...b })),
          )
        }
        return Demo
      },
    },
  },
  'Against the original': {
    Readings: {
      about: 'You against the original, reading by reading.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({ route: 'serial' })
          return h(Pane, { title: 'against the original', height: 290, style: { maxWidth: 480 } }, content.readings(v))
        }
        return Demo
      },
    },
    Suggestion: {
      about: 'One block of advice: was, now, and what it buys you.',
      draw() {
        const { Suggestion } = Meek
        return h(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
              gap: 16,
              alignItems: 'start',
            },
          },
          h(Suggestion, {
            name: 'comp.1',
            jp: '圧縮',
            tag: 'peaks',
            gain: '54 → 66 %',
            chosen: true,
            lines: [
              { k: 'threshold', was: '-14.0 dB', now: '-24.6 dB' },
              { k: 'attack', was: '3.0 ms', now: '1.8 ms' },
            ],
          }),
          h(Suggestion, {
            name: 'eq.1',
            jp: '音色',
            tag: 'clean-up',
            gain: '66 → 79 %',
            lines: [
              { k: 'band 1', was: '90 Hz', now: '118 Hz' },
              { k: 'band 2', now: 'bell 291 Hz -4.8 dB' },
            ],
          }),
        )
      },
    },
    Rows: {
      about: 'Rows to pick from: a name, a line about it, a number.',
      draw() {
        const { Pane, Rows } = Meek
        return h(
          Pane,
          { title: 'routes', height: 125, style: { maxWidth: 620 } },
          h(Rows, {
            rows: [
              { name: 'simple', about: 'eq | comp', value: '94 %' },
              { name: 'serial', about: 'eq | comp | comp | deess | eq | tape', value: '100 %' },
              { name: 'parallel', about: 'eq | (dry + comp) | deess | eq', value: '98 %' },
              { name: 'vintage', about: 'tube | comp | eq | double', value: '97 %' },
            ],
          }),
        )
      },
    },
    Listing: {
      about: 'A small text file: marks, names, values.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({ route: 'simple' })
          return h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
            h(Pane, { title: 'patch file', height: 236, style: { flex: '1 1 300px' } }, content.patch(v)),
            h(Pane, { title: 'block file', height: 236, style: { flex: '1 1 300px' } }, content.source(v)),
          )
        }
        return Demo
      },
    },
    Pairs: {
      about: 'Names on the left, values on the right.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({ sel: 1 })
          return h(Pane, { title: 'in your DAW', height: 268, style: { maxWidth: 420 } }, content.daw(v))
        }
        return Demo
      },
    },
    Heat: {
      about: 'What you end up changing, song by song.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek()
          return h(Pane, { title: 'your songs', height: 212, style: { maxWidth: 560 } }, content.house(v))
        }
        return Demo
      },
    },
  },
  'Song and commands': {
    Song: {
      about: 'The whole song: the original above the line, you below.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({ route: 'serial' })
          return h(Pane, { title: 'song', height: 118 }, content.song(v))
        }
        return Demo
      },
    },
    Log: {
      about: 'Everything you and meek did, as commands you can type.',
      draw() {
        const { Pane, content, useMeek } = Meek
        function Demo() {
          const [v] = useMeek({ route: 'simple', run: ['match', 'add drive after comp', 'comp ratio 3'] })
          return h(Pane, { title: 'console', height: 235 }, content.log(v))
        }
        return Demo
      },
    },
  },
  'On a phone': {
    Top: {
      about: 'What is open, how it compares, and how close you are.',
      draw() {
        const { usePhone, topOf } = Meek
        const One = (start) => topOf(usePhone(start))
        return onPhones(44, h(One, { place: 'block' }), h(One, { place: 'song' }))
      },
    },
    Steps: {
      about: 'The chain from top to bottom, with a word for how each block compares.',
      draw() {
        const { Steps, stepsOf, useMeek } = Meek
        function One({ route, hidden }) {
          const [v] = useMeek({ panes: ['chain'], route }),
            steps = stepsOf(v, (b) => b.pick()).map((s) => (s.name === hidden ? { ...s, word: 'by ear' } : s))
          return inMiddle(h(Steps, { steps }))
        }
        return onPhones(420, h(One, { route: 'simple', hidden: 'echo' }), h(One, { route: 'parallel' }))
      },
    },
    OpenBlock: {
      about: 'One block with everything it has. Nothing in it scrolls, so a thumb on a knob turns it.',
      draw() {
        const { OpenBlock, content, useMeek } = Meek
        function One(start) {
          const [v] = useMeek({ panes: ['editor'], route: 'simple', ...start })
          return inMiddle(h(OpenBlock, content.editor.props(v)))
        }
        return onPhones(560, h(One), h(One, { sel: 0, band: 1, run: ['match'] }))
      },
    },
    InHand: {
      about: 'The knob a thumb has hold of. Its number stands above the thumb.',
      draw() {
        const { InHand } = Meek
        return onPhones(
          44,
          inMiddle(h(InHand, { label: 'threshold', text: '-14.0 dB', targetText: '-26.6 dB' })),
          inMiddle(h(InHand, { label: 'pre-delay', text: '1/64', note: '= 29 ms', targetText: '1/32' })),
        )
      },
    },
    Path: {
      about: 'The chain as places to go, from your vocal to the mix.',
      draw() {
        const { Path, pathOf, usePhone } = Meek
        const One = (start) => h(Path, { label: 'The chain', words: pathOf(usePhone({ place: 'block', ...start })) })
        return onPhones(46, h(One), h(One, { route: 'parallel', sel: 2 }))
      },
    },
    Deck: {
      about: 'Play, where you are in the song, and whose voice you hear.',
      draw() {
        const { Deck, deckOf, usePhone } = Meek
        const One = (start) => h(Deck, deckOf(usePhone(start)))
        return onPhones(46, h(One), h(One, { place: 'song', run: ['hear original'] }))
      },
    },
  },
}
