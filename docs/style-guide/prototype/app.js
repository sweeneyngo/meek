/* What every press and command does, and what each pane shows. One copy per screen.
 * Base has setState(). START says how it opens, KNOWN how close each route is known to get. */
function makeApp(Base, START, KNOWN) {
  /* ---------- words and numbers on screen ---------- */
  const sign = (x, n = 1) => (x > 0.049 ? '+' : '') + (Math.abs(x) < 0.05 ? (0).toFixed(n) : x.toFixed(n))
  const fmtHz = (f) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + ' k' : f.toFixed(0) + ' ') + 'Hz'
  const show = (p, v) =>
    p.of
      ? v
      : p.unit === 'Hz'
        ? fmtHz(v)
        : p.unit === 'ms'
          ? (v < 10 ? v.toFixed(1) : v.toFixed(0)) + ' ms'
          : p.unit === 's'
            ? v.toFixed(2) + ' s'
            : p.unit === ':1'
              ? (v < 10 ? v.toFixed(1) : v.toFixed(0)) + ':1'
              : p.unit === '%'
                ? v.toFixed(0) + ' %'
                : p.unit === 'dB'
                  ? (p.a < 0 && p.b > 0 ? sign(v) : v.toFixed(1)) + ' dB'
                  : p.unit === 'ct'
                    ? v.toFixed(0) + ' ct'
                    : p.k === 'pan'
                      ? Math.abs(v) < 1
                        ? 'centre'
                        : Math.abs(v).toFixed(0) + (v < 0 ? ' L' : ' R')
                      : v.toFixed(0)
  const number = (t) => {
    const m = /^([+-]?[\d.]+)\s*(k?)(hz|ms|s|db|%|ct|:1)?$/i.exec(t || '')
    return m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : NaN
  }
  /* a cut and a notch have no gain */
  const flat = (q) => /cut|notch/.test(q.t)
  /** A band the way it is typed: `eq 2 3.20k +2.0 q1.10`. */
  const bandLine = (name, i, q) =>
    `${name} ${i + 1} ${fmtHz(q.f).replace(/ |Hz/g, '')} ${flat(q) ? '' : sign(q.g) + ' '}q${q.q.toFixed(2)}`
  /** A block after one press on `+` or `-`: `n` hundredths of a range on, or as many as it takes until `read` says something
   * else. Nothing at the end of the range. */
  function stepped(b, n, turn, read) {
    for (let k = 1; k <= 100; k++) {
      const q = copy(b)
      turn(q, (n * k) / 100)
      if (read(q) !== read(b)) return q
    }
  }
  /** What `3.2k +2 q1.1` sets on a band, or nothing if it can't be read. Gain and width can be left out. */
  function readBand(text, was) {
    const [, f, k, g, q] = /^([\d.]+)(k?)(?:hz)?(?: ([-+]?[\d.]+)(?:db)?)?(?: q([\d.]+))?$/.exec(text) || [],
      out = { f: f * (k ? 1000 : 1), g: +(g ?? was.g), q: +(q ?? was.q) }
    return Object.values(out).some(Number.isNaN) || (g && flat(was)) ? null : out
  }
  const NAME = {
    eq: 'eq',
    comp: 'comp',
    deess: 'deess',
    drive: 'drive',
    gate: 'gate',
    double: 'double',
    verb: 'verb',
    echo: 'echo',
    split: 'split',
    out: 'fader',
  }
  const JP = {
    eq: '音色',
    comp: '圧縮',
    deess: '歯擦音',
    drive: '歪み',
    gate: '遮断',
    double: '二重',
    verb: '残響',
    echo: '遅延',
    split: '分岐',
    out: '音量',
  }
  const WORD = {
    eq: ['eq'],
    comp: ['comp'],
    vca: ['comp', 'vca'],
    fet: ['comp', 'fet'],
    opto: ['comp', 'opto'],
    deess: ['deess'],
    drive: ['drive'],
    tube: ['drive', 'tube'],
    clip: ['drive', 'clip'],
    amp: ['drive', 'amp'],
    gate: ['gate'],
    double: ['double'],
    verb: ['verb'],
    plate: ['verb', 'plate'],
    hall: ['verb', 'hall'],
    room: ['verb', 'room'],
    spring: ['verb', 'spring'],
    echo: ['echo'],
    digital: ['echo', 'digital'],
    'ping-pong': ['echo', 'ping-pong'],
  }
  /** Builds a chain from one line of text. Blocks you already have keep their settings. */
  function parse(line, from, bpm) {
    const old = index(from).map((x) => x.b),
      d = { chain: [], sends: [], out: from.out, auto: from.auto },
      bits = line
        .replace(/=\s*(mix|fader).*$/, '')
        .split(/([|>])/)
        .map((x) => x.trim())
    let way = '|'
    for (const bit of bits) {
      if (bit === '|' || bit === '>') {
        way = bit
        continue
      }
      if (!bit || /^(vocal|vocal\.wav|mix)$/.test(bit)) continue
      const [first, ...rest] = bit.replace(/[()+]/g, ' ').trim().split(/\s+/),
        name = first.split('.')[0],
        [type, style] =
          name === 'tape'
            ? way === '>'
              ? ['echo', 'tape']
              : ['drive', 'tape']
            : NOTES[first.toUpperCase()]
              ? ['echo']
              : WORD[name] || []
      if (!type) return { wrong: first }
      const at = old.findIndex((b) => b.type === type && (!style || b.v.style === style)),
        any = at < 0 ? old.findIndex((b) => b.type === type) : at,
        b = any < 0 ? make(type) : copy(old.splice(any, 1)[0])
      if (style) b.v.style = style
      for (const w of [first, ...rest]) {
        const n = NOTES[w.toUpperCase()] ? w.toUpperCase() : null,
          v = number(w),
          k = n
            ? type === 'verb'
              ? 'pre'
              : 'time'
            : /:1$/.test(w)
              ? 'ratio'
              : /s$/.test(w) && !/ms$/.test(w)
                ? 'decay'
                : /ms$/.test(w)
                  ? type === 'verb'
                    ? 'pre'
                    : type === 'echo'
                      ? 'time'
                      : 'attack'
                  : /db$/.test(w)
                    ? BLOCKS[type].send
                      ? 'send'
                      : 'threshold'
                    : null,
          p = k && paramOf(type, k)
        if (!p || (!n && Number.isNaN(v))) continue
        if (n) {
          b.sync[k] = n
          b.v[k] = noteMs(n, bpm)
        } else {
          delete b.sync[k]
          b.v[k] = clamp(v, p.a, p.b)
        }
      }
      ;(BLOCKS[type].send && way === '>' ? d.sends : d.chain).push(b)
    }
    return { d }
  }
  const spell = (d) =>
    [
      'vocal',
      ...d.chain.map((b) =>
        b.type === 'split'
          ? b.lanes[1].map((x) => 'comp').join(' | ') || 'comp'
          : b.type === 'comp'
            ? `${{ tube: 'comp' }[b.v.style] || b.v.style} ${show(paramOf('comp', 'ratio'), b.v.ratio)}`
            : b.type === 'drive'
              ? b.v.style
              : NAME[b.type],
      ),
    ].join(' | ') +
    d.sends
      .map(
        (b) =>
          ' > ' +
          (b.type === 'verb'
            ? `${b.v.style} ${b.v.decay.toFixed(1)}s`
            : `${b.v.style} ${b.sync.time || b.v.time.toFixed(0) + 'ms'}`),
      )
      .join('')
  const nearNote = (v, bpm) =>
    Object.keys(NOTES).reduce((m, n) =>
      Math.abs(Math.log(noteMs(n, bpm) / v)) < Math.abs(Math.log(noteMs(m, bpm) / v)) ? n : m,
    )
  const FIX = {
    grit: 'drive',
    esses: 'deess',
    echo: 'echo',
    every: 'echo',
    tail: 'verb',
    length: 'verb',
    pre: 'verb',
    width: 'double',
    even: 'comp',
    punch: 'comp',
    tone: 'eq',
  }
  /* What a block is there for, and the word for too little and for too much of it. `Steps` in ../components.md has all the
   * words and the reading behind each. The made-up song has fewer readings, and nothing in it hides one. */
  const LAMPS = {
    comp: [['even', 'squashed', 'uneven']],
    deess: [['esses', 'too soft', 'too sharp']],
    drive: [['grit', 'too clean', 'too rough']],
    double: [['width', 'too narrow', 'too wide']],
    verb: [
      ['tail', 'too dry', 'too wet'],
      ['length', 'too short', 'too long'],
    ],
    echo: [
      ['echo', 'different', 'different'],
      ['every', 'different', 'different'],
    ],
    out: [['level', 'too quiet', 'too loud']],
  }
  /** How a block compares with the original, in a word. */
  function lamp(b, { rows, far }) {
    const row = (k) => rows.find((r) => r.k === k)
    if (!b.on) return 'off'
    if (b.type === 'eq') {
      const heard = (from, to) => mean(far.filter((_, i) => FREQ[i] >= from && FREQ[i] < to)),
        [most, less, more] = [
          [heard(4000, 15000), 'dull', 'harsh'],
          [heard(900, 4000), 'hollow', 'honky'],
          [heard(90, 900), 'thin', 'muddy'],
        ].reduce((a, z) => (Math.abs(z[0]) > Math.abs(a[0]) ? z : a))
      return row('tone').ok ? 'match' : most < 0 ? less : more
    }
    if (b.type === 'echo' && row('echo').yours <= -36) return 'missing'
    const off = (LAMPS[b.type] || []).find(([k]) => !row(k).ok)
    return off ? off[row(off[0]).d < 0 ? 1 : 2] : LAMPS[b.type] ? 'match' : ''
  }
  const laneOf = (d, key) =>
    key === 'c'
      ? d.chain
      : key === 's'
        ? d.sends
        : (([id, n]) => d.chain.find((b) => b.id === id).lanes[n])(key.split('.'))
  /** Every block with the name you would type for it. */
  function index(d) {
    const list = [],
      put = (b, lane, i) => {
        list.push({ b, lane, i })
        b.lanes?.forEach((l, n) => l.forEach((x, j) => put(x, `${b.id}.${n}`, j)))
      }
    d.chain.forEach((b, i) => put(b, 'c', i))
    d.sends.forEach((b, i) => put(b, 's', i))
    list.push({ b: d.out, lane: null, i: 0 })
    const many = {},
      now = {}
    for (const x of list) many[x.b.type] = (many[x.b.type] || 0) + 1
    for (const x of list) {
      now[x.b.type] = (now[x.b.type] || 0) + 1
      x.name = NAME[x.b.type] + (many[x.b.type] > 1 ? '.' + now[x.b.type] : '')
    }
    return list
  }
  const brief = (b) => {
    const v = b.v
    return {
      eq: () => {
        const n = b.bands.filter((x) => x.on).length
        return n + (n === 1 ? ' band' : ' bands')
      },
      comp: () => show(paramOf('comp', 'ratio'), v.ratio),
      deess: () => '-' + v.range.toFixed(0) + ' dB',
      drive: () => v.style + ' ' + v.drive.toFixed(0),
      gate: () => v.threshold.toFixed(0) + ' dB',
      double: () => v.voices + ' copies',
      verb: () => v.decay.toFixed(1) + ' s',
      echo: () => b.sync.time || v.time.toFixed(0) + ' ms',
      split: () => v.b.toFixed(0) + ' dB',
      out: () => sign(v.level) + ' dB',
    }[b.type]()
  }
  /** What changed in a block, control by control: [name, before, after]. */
  function changes(a, b) {
    const out = []
    if (a.on !== b.on) out.push(['', a.on ? 'on' : 'off', b.on ? 'on' : 'off'])
    if (a.lock !== b.lock) out.push(['', a.lock ? 'locked' : 'free', b.lock ? 'locked' : 'free'])
    const say = (x, p) => (p.of ? x.v[p.k] : p.note && x.sync[p.k] ? x.sync[p.k] : show(p, x.v[p.k]))
    for (const p of BLOCKS[a.type].params)
      if (
        p.of || (p.note && a.sync[p.k] && b.sync[p.k])
          ? say(a, p) !== say(b, p)
          : Math.abs(toU(p, a.v[p.k]) - toU(p, b.v[p.k])) > 0.008
      )
        out.push([p.label, say(a, p), say(b, p)])
    const parts = (z) => [
      TYPES[z.t],
      fmtHz(z.f),
      /cut|notch/.test(z.t) ? '' : sign(z.g) + ' dB',
      'q' + z.q.toFixed(1),
      z.dyn ? 'dynamic' : '',
      z.on ? '' : 'off',
    ]
    for (let i = 0; i < Math.max(a.bands?.length || 0, b.bands?.length || 0); i++) {
      const x = a.bands[i],
        y = b.bands[i],
        p = x ? parts(x) : [],
        q = y ? parts(y) : [],
        at = [0, 1, 2, 3, 4, 5].filter((k) => !x || !y || p[k] !== q[k]),
        text = (z) =>
          at
            .map((k) => z[k])
            .filter(Boolean)
            .join(' ')
      if (at.length) out.push([`band ${i + 1}`, text(p), text(q) || (y ? 'plain' : '')])
    }
    return out
  }
  const MAPS = {
    REAPER: {
      eq: 'ReaEQ',
      comp: 'ReaComp',
      deess: 'ReaXcomp, one band',
      drive: 'JS Saturation',
      gate: 'ReaGate',
      double: 'JS Chorus (Stereo)',
      verb: 'ReaVerbate',
      echo: 'ReaDelay',
      out: 'Track fader',
      words: {
        q: 'Bandwidth (oct)',
        knee: 'Knee size',
        mix: 'Wet / dry',
        key: 'Detector highpass',
        pre: 'Initial delay',
        decay: 'Room size',
        damp: 'Lowpass',
        low: 'Hipass',
        width: 'Stereo width',
        time: 'Length (time)',
        send: 'Send level',
      },
    },
    'FabFilter + Valhalla': {
      eq: 'Pro-Q',
      comp: 'Pro-C',
      deess: 'Pro-DS',
      drive: 'Saturn',
      gate: 'Pro-G',
      double: 'Valhalla Space Modulator',
      verb: 'ValhallaPlate',
      echo: 'ValhallaDelay',
      out: 'Track fader',
      words: {
        q: 'Q',
        key: 'Side chain high-pass',
        pre: 'PreDelay',
        damp: 'High cut',
        low: 'Low cut',
        time: 'Delay time',
        send: 'Send level',
      },
    },
    'Ableton Live': {
      eq: 'EQ Eight',
      comp: 'Compressor',
      deess: 'Multiband Dynamics',
      drive: 'Saturator',
      gate: 'Gate',
      double: 'Chorus-Ensemble',
      verb: 'Reverb',
      echo: 'Echo',
      out: 'Track volume',
      words: {
        q: 'Q',
        mix: 'Dry/Wet',
        key: 'Sidechain EQ',
        pre: 'Predelay',
        decay: 'Decay Time',
        damp: 'Hi Cut',
        low: 'Lo Cut',
        width: 'Stereo',
        time: 'Time',
        send: 'Send level',
      },
    },
  }
  const PANES = {
    chain: 'chain',
    pipe: 'pipe',
    editor: 'block',
    readings: 'against the original',
    routes: 'routes',
    review: 'suggestions',
    patch: 'patch file',
    song: 'song',
    takes: 'takes',
    house: 'your songs',
    blocks: 'blocks',
    source: 'block file',
    daw: 'in your DAW',
    log: 'console',
    color: 'color',
    type: 'type',
  }
  let pid = 0
  const pane = (type, h = 1) => ({ id: 'p' + ++pid, type, h }),
    col = (w, ...panes) => ({ id: 'c' + ++pid, w, panes }),
    row = (h, ...cols) => ({ id: 'r' + ++pid, h, cols })
  const CHAIN_H = 'clamp(144px, 18vh, 168px)',
    SONG_H = 'clamp(86px, 11.2vh, 112px)',
    strip = () => row(SONG_H, col(1, pane('song')))
  const LAYOUTS = {
    bench: () => [
      row(CHAIN_H, col(1, pane('chain'))),
      row(0, col(2.6, pane('editor')), col(1, pane('readings', 2.35), pane('routes', 1))),
      strip(),
    ],
    focus: () => [row(0, col(1, pane('editor'))), row(CHAIN_H, col(1, pane('pipe')))],
    review: () => [
      row(0, col(1.25, pane('review')), col(1.6, pane('editor')), col(0.95, pane('readings', 1.5), pane('takes', 1))),
      strip(),
    ],
    console: () => [row(0, col(1, pane('log')), col(1.1, pane('editor', 2.65), pane('readings', 1))), strip()],
    library: () => [
      row(CHAIN_H, col(1, pane('chain'))),
      row(
        0,
        col(1.3, pane('blocks')),
        col(1.1, pane('patch', 1), pane('source', 1.25)),
        col(1, pane('daw', 1.3), pane('house')),
      ),
    ],
    look: () => [
      row(CHAIN_H, col(1, pane('chain'))),
      row(0, col(1.05, pane('color')), col(0.95, pane('type')), col(1.35, pane('editor'))),
    ],
  }
  /* Lists you pick from by name. Each can be typed, and shows itself before you decide. */
  const TEXTURE = { bayer: 'an even weave', dots: 'round dots, like print', lines: 'stripes', noise: 'grain' }
  const LOOKS = {
    theme: {
      of: (l) => [...THEMES.map(([k, mood]) => [k, mood]), ...(l.mine ? [['mine', 'your own']] : [])],
      set: (k) => ({ scheme: k }),
      now: (l) => l.scheme,
    },
    font: { of: () => Object.entries(PAIRS).map(([k, v]) => [k, v[2]]), set: pairOf, now: pairName },
    titles: {
      of: () =>
        Object.entries(FACES)
          .filter(([, v]) => v.title)
          .map(([k, v]) => [k, v.name]),
      set: (k) => ({ titles: k }),
      now: (l) => l.titles,
    },
    text: {
      of: () =>
        Object.entries(FACES)
          .filter(([, v]) => v.text)
          .map(([k, v]) => [k, v.name]),
      set: (k) => ({ text: k }),
      now: (l) => l.text,
    },
    dither: { of: () => Object.entries(TEXTURE), set: (k) => ({ dither: k }), now: (l) => l.dither },
    dots: {
      of: () => [
        ['2', 'fine'],
        ['3', 'as drawn'],
        ['4', 'coarse'],
        ['5', 'very coarse'],
      ],
      set: (k) => ({ cell: +k }),
      now: (l) => String(l.cell),
    },
    scan: {
      of: () => [
        ['on', 'thin dark lines over everything'],
        ['off', 'clean'],
      ],
      set: (k) => ({ scan: k === 'on' }),
      now: (l) => (l.scan ? 'on' : 'off'),
    },
  }
  const PICKS = {
    layout: Object.keys(LAYOUTS),
    route: Object.keys(ROUTES),
    part: ['song', 'verse', 'chorus'],
    close: Object.keys(NEAR),
    hear: ['original', 'you', 'dry'],
  }
  const HELP = [
    ['vocal | eq | fet 4:1 | opto > plate 1.8s > 1/4', 'type a whole chain as one line'],
    ['match', 'fit every unlocked block to the original'],
    ['match <block>', 'fit just that block'],
    ['add <block>', 'put a block at the end, or: add comp after eq'],
    ['rm <block>', 'take a block out'],
    ['mv <block> <place>', 'move a block'],
    ['bypass <block>', 'switch it off or on'],
    ['lock <block>', 'meek leaves it alone'],
    ['split <block>', 'run it beside the dry voice'],
    ['route <name>', 'start from another kind of chain'],
    ['part <name>', 'match the song, the verses or the choruses'],
    ['close <how>', 'loose, close or exact'],
    ['bpm 128', 'set the tempo'],
    ['hear <what>', 'original, you or dry'],
    ['theme <name>', 'colors. Or your own: theme #0e0c0c #f1ece6 #ff4a14 #38b6e8'],
    ['font <name>', 'a pair of faces, for titles and for text'],
    ['titles <face>', 'only the titles'],
    ['text <face>', 'only the text'],
    ['dither <name>', 'what the pictures are woven from'],
    ['dots <2-5>', 'how big the dots are'],
    ['scan <on>', 'screen lines on or off'],
    ['layout <name>', 'bench, focus, review, console, library, look'],
    ['save <name>', 'keep this chain as a take'],
    ['take 2', 'go back to a take'],
    ['undo', 'one step back'],
  ]
  /* A knob as a ring of dots. The outer mark is where meek would put it. */
  const ringAt = (deg, r) => {
    const t = ((deg - 90) * Math.PI) / 180
    return Math.round(12 + r * Math.cos(t)) + ' ' + Math.round(12 + r * Math.sin(t))
  }
  function dial(u, want) {
    let lit = '',
      dim = '',
      hand = ''
    const deg = -135 + 270 * clamp(u, 0, 1)
    for (let k = 0; k < 19; k++) {
      const a = -135 + 15 * k,
        d = 'M' + ringAt(a, 9) + 'h2v2h-2z'
      if (a <= deg + 1) lit += d
      else dim += d
    }
    for (let r = 1; r < 6.5; r += 1) hand += 'M' + ringAt(deg, r) + 'h2v2h-2z'
    return { lit, dim, hand, want: want == null ? '' : 'M' + ringAt(-135 + 270 * clamp(want, 0, 1), 12) + 'h2v2h-2z' }
  }

  class Component extends Base {
    state = (() => {
      const d = build(START.route || 'serial')
      return {
        d,
        rec: null,
        sel: d.chain[START.sel ?? 1].id,
        band: Number(START.band ?? 0), // text, when it comes from the address
        ear: 'you',
        part: 'song',
        care: { tone: 1, dynamics: 1, space: 1, level: 1 },
        near: 'close',
        bpm: 128,
        look: {
          scheme: 'signal',
          mine: null,
          ...pairOf(START.look?.pair || 'pixel'),
          dither: 'bayer',
          cell: 3,
          scan: true,
          ...START.look,
        },
        peek: null,
        slot: 'you',
        pick: toHsl('#FF4A14'),
        hex: null,
        layout: START.layout || 'bench',
        rows: LAYOUTS[START.layout || 'bench'](),
        log: [[START.last || 'meek match night-train --route ' + (START.route || 'serial'), 0]],
        cmd: null,
        hint: null,
        menu: null,
        looks: false,
        takes: [
          { n: 1, score: 0.38, note: 'dry', d: { chain: [], sends: [], out: make('out') } },
          { n: 2, score: 0.52, note: 'first chain', d: copy(d) },
        ],
        playing: false,
        at: 25.2,
        busy: false,
        daw: 'REAPER',
        skip: {},
        drag: null,
        flash: null,
        tried: {},
      }
    })()
    els = {}
    refs_ = {}
    paints = {}
    past = []
    next = []
    componentDidMount() {
      try {
        if (!START.alone) {
          this.radio = new BroadcastChannel('meek look')
          this.radio.onmessage = (e) => this.setState({ look: { ...e.data } })
        }
      } catch {}
      this.advise(0)
      this.rate()
      if (START.run)
        setTimeout(() => {
          this.still = 1
          for (const q of START.run) this.run(q)
          this.still = 0
        }, 60)
      if (START.cmd) this.setState({ cmd: START.cmd })
    }
    componentWillUnmount() {
      this.radio?.close()
      cancelAnimationFrame(this.frame)
      cancelAnimationFrame(this.tick)
      cancelAnimationFrame(this.drawing)
      clearTimeout(this.wait)
      clearTimeout(this.blink)
      this.watch?.disconnect()
    }

    /* pictures: each canvas is redrawn after every change, at the size it has now */
    cv(id, paint) {
      this.paints[id] = paint
      return (this.refs_[id] ||= (el) => {
        if (el) {
          this.els[id] = el
          if (typeof ResizeObserver !== 'undefined') {
            this.watch ||= new ResizeObserver(() => this.draw())
            this.watch.observe(el)
          }
        } else delete this.els[id]
        this.draw()
      })
    }
    draw() {
      this.drawing ||= requestAnimationFrame(() => {
        this.drawing = 0
        if (this.scroller && this.said !== this.state.log.length) {
          this.said = this.state.log.length
          this.scroller.scrollTop = 1e6
        }
        for (const [id, paint] of Object.entries(this.paints)) {
          const el = this.els[id]
          if (!el || !el.isConnected || !el.clientWidth) continue
          if (id.startsWith('lamps')) {
            paint(el)
            continue
          }
          const small = id.startsWith('st'),
            s = new Screen(el, this.look, small ? Math.max(2, this.look.cell - 1) : this.look.cell)
          paint(s)
          s.show()
        }
      })
    }

    /* changes: every one is also a command, shown on the last line */
    say(line, kind = 0, lines = []) {
      this.setState((s) => ({ log: [...s.log, [line, kind], ...lines.map((x) => [x, 2])].slice(-120) }))
    }
    commit(d, line, before = this.state.d) {
      this.past.push(before)
      if (this.past.length > 80) this.past.shift()
      this.next = []
      this.setState({ d })
      if (line) this.say(line, 0, this.result(before, d))
      this.advise()
    }
    result(a, b) {
      const x = index(a),
        y = index(b),
        out = [],
        pct = (d) => Math.round(100 * this.score(d)) + ' %'
      for (const q of y) {
        const o = x.find((z) => z.b.id === q.b.id)
        if (!o) {
          out.push(`${q.name}  added, ${brief(q.b)}`)
          continue
        }
        for (const [k, was, now] of changes(o.b, q.b))
          out.push(
            `${q.name}  ` +
              (k ? [k, was, was && now ? '→' : was ? 'removed' : '', now].filter(Boolean).join(' ') : now),
          )
      }
      for (const q of x) if (!y.some((z) => z.b.id === q.b.id)) out.push(`${q.name}  removed`)
      const off = this.left(b)
      out.push(
        `match  ${pct(a)} → ${pct(b)}` +
          (off.length
            ? `, still off: ${off.map((r) => r.label + (r.add ? ` (add ${NAME[r.add]})` : '')).join(', ')}`
            : ', nothing left to fix'),
      )
      return out
    }
    /** Readings still off, and the block that would reach one when the chain has none. */
    left(d) {
      const { part, near, care } = this.state,
        ix = index(d)
      return compare(read(play(d), part, d.auto), part, near)
        .rows.filter((r) => !r.ok && care[r.group] && !(r.none && r.k !== 'echo'))
        .map((r) => ({
          label: r.label,
          k: r.k,
          add: FIX[r.k] && !ix.some((x) => x.b.type === FIX[r.k] && x.b.on) ? FIX[r.k] : null,
        }))
    }
    edit(line, fn) {
      const d = copy(this.state.d)
      fn(d, index(d))
      this.commit(d, line)
    }
    undo = () => {
      const d = this.past.pop()
      if (!d) return this.say('nothing to undo', 1)
      this.next.push(this.state.d)
      this.setState({ d })
      this.say('undo')
      this.advise()
    }
    redo = () => {
      const d = this.next.pop()
      if (!d) return this.say('nothing to redo', 1)
      this.past.push(this.state.d)
      this.setState({ d })
      this.say('redo')
      this.advise()
    }
    /* what meek would do with the chain as it stands: the marks beside every control */
    advise(ms = 160) {
      clearTimeout(this.wait)
      this.wait = setTimeout(() => {
        const { d, part, care, bpm } = this.state,
          rec = solve(d, { part, care, bpm })
        this.setState({ rec: this.score(rec) - this.score(d) < 0.01 ? copy(d) : rec })
      }, ms)
    }
    rate() {
      const { part, care, bpm } = this.state,
        key = (this.rated = [part, bpm, ...Object.values(care)].join())
      if (key === 'song,128,1,1,1,1') return this.setState({ tried: { ...KNOWN } })
      this.setState({ tried: {} })
      Object.keys(ROUTES).forEach((k, i) =>
        setTimeout(
          () => {
            if (this.rated !== key) return
            const f = solve(build(k, bpm), { part, care, bpm })
            f.auto = { [f.sends[0].id + '.send']: { ...ORIGINAL.sends } }
            const n = total(compare(read(play(f), part, f.auto), part, 'close').rows, care)
            this.setState((s) => ({ tried: { ...s.tried, [k]: n } }))
          },
          400 + 140 * i,
        ),
      )
    }
    score(d = this.state.d) {
      const { part, near, care } = this.state
      return total(compare(read(play(d), part, d.auto), part, near).rows, care)
    }
    match(only = null, quiet = false) {
      cancelAnimationFrame(this.frame)
      if (this.state.busy) return this.setState({ busy: false })
      const { d: from, part, care, bpm } = this.state,
        to = solve(from, { part, care, only, bpm }),
        name = only ? index(from).find((x) => x.b.id === only).name : ''
      if (!only && care.space)
        for (const b of to.sends)
          if (b.type === 'verb' && b.on && !b.lock) to.auto = { ...to.auto, [b.id + '.send']: { ...ORIGINAL.sends } }
      const end = () => {
        this.past.push(from)
        this.setState((s) => ({
          d: to,
          busy: false,
          takes: only
            ? s.takes
            : [...s.takes, { n: s.takes.length + 1, score: this.score(to), note: 'match', d: copy(to) }],
          flash: only || quiet || this.still ? null : Math.round(100 * this.score(to)),
        }))
        this.say(('match ' + name).trim(), 0, this.result(from, to))
        this.advise(40)
        clearTimeout(this.blink)
        this.blink = setTimeout(() => this.setState({ flash: null }), 1100)
      }
      if (quiet || this.still || matchMedia('(prefers-reduced-motion: reduce)').matches) return end()
      const a = index(from),
        b = index(to),
        began = performance.now()
      this.setState({ busy: true, ear: 'you' })
      const step = (now) => {
        const d = copy(to),
          list = index(d)
        let going = false
        list.forEach((x, i) => {
          const e0 = clamp((now - began - i * 90) / 520, 0, 1),
            e = e0 * e0 * (3 - 2 * e0),
            old = a.find((y) => y.b.id === x.b.id)?.b
          if (e0 < 1) going = true
          if (!old) return
          for (const p of BLOCKS[x.b.type].params)
            if (!p.of) x.b.v[p.k] = fromU({ ...p, whole: 0 }, lerp(toU(p, old.v[p.k]), toU(p, x.b.v[p.k]), e))
          x.b.bands?.forEach((q, j) => {
            const o = old.bands[j]
            for (const k of ['f', 'g', 'q'])
              q[k] = o ? fromU(BAND[k], lerp(toU(BAND[k], o[k]), toU(BAND[k], q[k]), e)) : k === 'g' ? q.g * e : q[k]
          })
        })
        if (!this.state.busy) return end()
        if (!going) return end()
        this.setState({ d })
        this.frame = requestAnimationFrame(step)
      }
      this.frame = requestAnimationFrame(step)
    }
    play = () => {
      const on = !this.state.playing
      cancelAnimationFrame(this.tick)
      this.setState({ playing: on })
      this.say(on ? 'play' : 'stop')
      if (!on) return
      let was = performance.now()
      const go = (now) => {
        const t = this.state.at + (now - was) / 1000
        was = now
        this.setState({ at: t > LENGTH ? 0 : t })
        this.tick = requestAnimationFrame(go)
      }
      this.tick = requestAnimationFrame(go)
    }

    /* hands: follow the pointer until it lets go. A second finger has to wait, and a thumb wobbles before it means to move */
    second = (e) => this.holding && !e.isPrimary
    hold = (e, move, done) => {
      if (this.second(e)) return
      this.holding = true
      e.preventDefault()
      e.stopPropagation?.()
      const still = e.pointerType === 'touch' ? 8 : 3
      let x = e.clientX,
        y = e.clientY,
        moved = false
      const on = (ev) => {
          if (ev.pointerId !== e.pointerId) return
          if (!moved && Math.hypot(ev.clientX - x, ev.clientY - y) < still) return
          if (!moved && still > 3) [x, y] = [ev.clientX, ev.clientY]
          moved = true
          move(ev.clientX - x, ev.clientY - y, ev)
        },
        off = (ev) => {
          if (ev.pointerId !== e.pointerId) return
          this.holding = false
          window.removeEventListener('pointermove', on)
          window.removeEventListener('pointerup', off)
          window.removeEventListener('pointercancel', off)
          done?.(moved, ev)
        }
      window.addEventListener('pointermove', on)
      window.addEventListener('pointerup', off)
      window.addEventListener('pointercancel', off)
    }
    /** How much of its range a drag turns a knob. A thumb moves in an arc, so only the way it set off in counts. */
    travel(e) {
      if (e.pointerType !== 'touch') return (dx, dy, ev) => (dx - dy) / (ev.shiftKey ? 900 : 220)
      let across = null
      return (dx, dy, ev) => {
        across ??= Math.abs(ev.clientX - e.clientX) > Math.abs(ev.clientY - e.clientY)
        return (across ? dx : -dy) / 300
      }
    }
    turn(id, fn, line) {
      const before = this.state.d
      return [
        (...a) => {
          const d = copy(before)
          fn(index(d).find((x) => x.b.id === id).b, ...a)
          this.setState({ d })
        },
        (moved, ev) => {
          /* the phone took the finger away, to scroll or for a call: nobody let go of the knob there */
          if (ev?.type === 'pointercancel') return this.setState({ d: before })
          if (moved) {
            const x = index(this.state.d).find((y) => y.b.id === id)
            this.commit(this.state.d, line(x.b, x.name), before)
          }
        },
      ]
    }
    /** Moves a control by a share of its range, or by one note. */
    nudge(b, p, n) {
      if (!p.note || !b.sync[p.k]) return this.setParam(b, p, toU(p, b.v[p.k]) + n)
      const all = Object.keys(NOTES).sort((m, k) => NOTES[m] - NOTES[k]),
        i = clamp(all.indexOf(b.sync[p.k]) + Math.sign(n), 0, all.length - 1)
      b.sync[p.k] = all[i]
      b.v[p.k] = noteMs(all[i], this.state.bpm)
    }
    setParam(b, p, u) {
      let v = fromU(p, u)
      if (p.note && b.sync[p.k]) {
        b.sync[p.k] = nearNote(v, this.state.bpm)
        v = noteMs(b.sync[p.k], this.state.bpm)
      }
      b.v[p.k] = v
    }
    text(b, p) {
      return p.note && b.sync[p.k]
        ? b.sync[p.k]
        : show(p, b.v[p.k])
            .replace(/ (k?)(Hz|ms|s|dB|%|ct)$/, '$1$2')
            .replace('Hz', 'hz')
            .replace('dB', 'db')
    }

    /* typing */
    /** Opens a block that was asked for by its name or with a key. A phone has to go there. */
    show(to) {
      this.setState(to)
      this.shown?.()
    }
    run(line) {
      const w = line.trim().toLowerCase().split(/\s+/),
        [a, ...r] = w,
        { d, look } = this.state,
        ix = index(d),
        it = (n) =>
          ix.find((x) => x.name === n) ||
          ix.find((x) => x.b.tag && x.b.tag === n) ||
          ix.find((x) => x.name.split('.')[0] === n),
        bad = (t) => this.say(t, 1),
        need = (n, fn) => {
          const x = it(n)
          return x ? fn(x) : bad(`no block called "${n ?? ''}"`)
        }
      if (/[|>]/.test(line)) {
        const { d: made, wrong } = parse(line.toLowerCase(), d, this.state.bpm)
        if (wrong) return bad(`no block called "${wrong}"`)
        if (!made.chain.length && !made.sends.length) return bad('a chain needs at least one block')
        this.setState({ sel: (made.chain[0] || made.sends[0]).id, band: 0 })
        return this.commit(made, line.trim())
      }
      if (!a) return
      const type = (t) => Object.keys(NAME).find((k) => NAME[k] === t || BLOCKS[k].name.toLowerCase() === t),
        pick = (k, of, set) => (of.includes(r[0]) ? (set(r[0]), this.say(line)) : bad(`${k}: ${of.join(', ')}`))
      if (a === 'match') return r[0] ? need(r[0], (x) => this.match(x.b.id)) : this.match()
      if (a === 'add') {
        const t = type(r[0])
        if (!t || t === 'out')
          return bad(
            'add: ' +
              Object.keys(NAME)
                .filter((k) => k !== 'out')
                .map((k) => NAME[k])
                .join(', '),
          )
        const near = r[2] && it(r[2])
        return this.add(t, near && near.lane ? near.lane + ':' + (near.i + (r[1] === 'before' ? 0 : 1)) : undefined)
      }
      if (a === 'rm') return need(r[0], (x) => this.remove(x.b.id))
      if (a === 'bypass') return need(r[0], (x) => this.flip(x.b.id, 'on'))
      if (a === 'lock') return need(r[0], (x) => this.flip(x.b.id, 'lock'))
      if (a === 'split') return need(r[0], (x) => this.beside(x.b.id))
      if (a === 'mv')
        return need(r[0], (x) =>
          x.lane
            ? this.move(
                x.b.id,
                x.lane + ':' + clamp((parseInt(r[1]) || 1) - 1 + (parseInt(r[1]) - 1 > x.i ? 1 : 0), 0, 99),
              )
            : bad('the fader stays last'),
        )
      if (a === 'route') return pick('route', Object.keys(ROUTES), (v) => this.route(v))
      if (a === 'part')
        return pick('part', PICKS.part, (v) => {
          this.setState({ part: v })
          this.advise(20)
          setTimeout(() => this.rate(), 30)
        })
      if (a === 'close') return pick('close', Object.keys(NEAR), (v) => this.setState({ near: v }))
      if (a === 'hear') return pick('hear', PICKS.hear, (v) => this.setState({ ear: v }))
      if (a === 'layout') return pick('layout', PICKS.layout, (v) => this.setState({ layout: v, rows: LAYOUTS[v]() }))
      if (a === 'theme' && r[0]?.startsWith('#'))
        return r.length >= 4 && r.length <= 5 && r.every((x) => /^#[0-9a-f]{6}$/.test(x))
          ? (this.dress({ scheme: 'mine', mine: theme(...r.map((x) => x.toUpperCase())) }), this.say(line))
          : bad('theme: screen, text, you, original, and frames if you like, each as #0e0c0c')
      if (LOOKS[a])
        return pick(
          a,
          LOOKS[a].of(look).map(([k]) => k),
          (v) => this.dress(LOOKS[a].set(v)),
        )
      if (a === 'bpm') {
        const n = number(r[0])
        return n >= 40 && n <= 260 ? this.tempo(n) : bad('bpm: 40 to 260')
      }
      if (a === 'play' || a === 'stop') return this.play()
      if (a === 'undo') return this.undo()
      if (a === 'redo') return this.redo()
      if (a === 'save') {
        const n = this.state.takes.length + 1,
          note = r.join(' ') || 'by hand'
        this.setState((s) => ({ takes: [...s.takes, { n, score: this.score(d), note, d: copy(d) }] }))
        return this.say(line, 0, [`take ${n}  "${note}", ${Math.round(100 * this.score(d))} %`])
      }
      if (a === 'take') {
        const k = this.state.takes.find((q) => q.n === +r[0] || q.note === r.join(' '))
        return k ? this.back(k) : bad(`take: 1 to ${this.state.takes.length}`)
      }
      return need(a, (x) => {
        if (!r.length) return this.show({ sel: x.b.id })
        if (x.b.type === 'eq' && r[0] === '+') {
          const t = Object.keys(TYPES).find((k) => k === r[1]) || 'bell',
            f = number(r[2])
          return f
            ? this.edit(line, (n) =>
                index(n)
                  .find((y) => y.b.id === x.b.id)
                  .b.bands.push(
                    band(t, clamp(f, 20, 20000), number(r[3]) || 0, number((r[4] || '').replace(/^q/, '')) || 1),
                  ),
              )
            : bad('eq + bell 3.2k +2 q1.1')
        }
        const i = r[0] - 1,
          was = x.b.type === 'eq' && x.b.bands[i]
        if (was && r[1]) {
          const now = readBand(r.slice(1).join(' '), was)
          if (!now) return bad(bandLine(x.name, i, was))
          return this.edit(line, (n) => {
            const z = index(n).find((y) => y.b.id === x.b.id).b.bands[i]
            for (const k in now) z[k] = clamp(now[k], BAND[k].a, BAND[k].b)
          })
        }
        const p = BLOCKS[x.b.type].params.find(
          (q) =>
            q.k === r[0] ||
            q.label === r[0] ||
            q.label.startsWith(r[0]) ||
            q.label.replace(/\W/g, '') === r[0].replace(/\W/g, ''),
        )
        if (!p) return bad(`${x.name}: ${BLOCKS[x.b.type].params.map((q) => q.label.replace(/ /g, '-')).join(', ')}`)
        if (p.of)
          return p.of.includes(r[1])
            ? this.edit(line, (n) => (index(n).find((y) => y.b.id === x.b.id).b.v[p.k] = r[1]))
            : bad(`${p.label}: ${p.of.join(', ')}`)
        const note = (r[1] || '').toUpperCase()
        if (p.note && NOTES[note])
          return this.edit(line, (n) => {
            const b = index(n).find((y) => y.b.id === x.b.id).b
            b.sync[p.k] = note
            b.v[p.k] = noteMs(note, this.state.bpm)
          })
        const v = number(r[1])
        return Number.isNaN(v)
          ? bad(`${p.label}: a number from ${show(p, p.a)} to ${show(p, p.b)}`)
          : this.edit(line, (n) => {
              const b = index(n).find((y) => y.b.id === x.b.id).b
              delete b.sync[p.k]
              b.v[p.k] = clamp(v, p.a, p.b)
            })
      })
    }
    /** Whether a line is picking from a list, such as "theme am". */
    lists(t) {
      const w = t.split(/\s+/)
      return w.length === 2 && w[1][0] !== '#' && (!!LOOKS[w[0]] || !!PICKS[w[0]])
    }
    /** The hint that is lit: where you moved to, else the one in use, else the first. */
    lit(t, list) {
      if (this.state.hint != null) return clamp(this.state.hint, 0, Math.max(0, list.length - 1))
      const [a, b] = t.split(/\s+/)
      return this.lists(t) && !b && LOOKS[a]
        ? Math.max(
            0,
            list.findIndex(([x]) => x === `${a} ${LOOKS[a].now(this.state.look)}`),
          )
        : 0
    }
    hints(t) {
      const { d } = this.state,
        ix = index(d),
        w = t.split(/\s+/),
        a = w[0],
        has = ix.find((x) => x.name === a)
      if (has && w.length === 2)
        return BLOCKS[has.b.type].params
          .filter((p) => p.label.replace(/ /g, '-').startsWith(w[1]))
          .map((p) => [
            `${a} ${p.label.replace(/ /g, '-')} ${this.text(has.b, p)}`,
            p.of
              ? p.of.join(', ')
              : p.note
                ? `${show(p, p.a)} to ${show(p, p.b)}, or a note such as 1/16`
                : `${show(p, p.a)} to ${show(p, p.b)}`,
          ])
      if (a === 'add' && w.length === 2)
        return Object.keys(NAME)
          .filter((k) => k !== 'out' && NAME[k].startsWith(w[1]))
          .map((k) => ['add ' + NAME[k], BLOCKS[k].about])
      if (this.lists(t))
        return (
          LOOKS[a] ? LOOKS[a].of(this.state.look) : PICKS[a].map((k) => [k, a === 'route' ? ROUTES[k].about : ''])
        )
          .filter(([k]) => k.startsWith(w[1]))
          .map(([k, about]) => [`${a} ${k}`, about])
      if (w.length > 1) return HELP.filter(([c]) => c.split(' ')[0] === a)
      return [
        ...HELP.filter(([c]) => c.startsWith(a)),
        ...ix
          .filter((x) => x.name.startsWith(a))
          .map((x) => [x.name, BLOCKS[x.b.type].name + (x.b.tag ? ', ' + x.b.tag : '')]),
      ]
    }
    pipe = () => this.prefill(spell(this.state.d), true)
    bottom = (el) => {
      if (!el || el === this.scroller) return
      this.scroller = el
      const again = () => {
        this.said = 0
        this.draw()
      }
      document.fonts?.ready.then(again)
      setTimeout(again, 700)
    }
    /** Opens the last line with `t` in it, and the last word ready to be typed over. Or the `nth` one, or none at the `end`. */
    prefill = (t, end, nth = t.split(' ').length - 1) => {
      this.fresh = [t, end, nth]
      this.setState({ cmd: t, hint: null })
      setTimeout(this.aim, 20)
    }
    aim = () => {
      const el = this.prompt
      if (!el || !this.fresh || el.value !== this.fresh[0]) return
      const [t, end, nth] = this.fresh,
        words = t.split(' '),
        to = words.slice(0, nth + 1).join(' ').length,
        over = end ? '' : words[nth].replace(/^q(?=\d)/, '')
      this.fresh = null
      el.focus()
      el.setSelectionRange?.(to - over.length, to)
    }

    /* the look: a change to it is seen by every open copy of meek */
    dress(x) {
      const look = { ...this.state.look, ...x }
      this.setState({ look, peek: null })
      this.radio?.postMessage(look)
    }
    hover = (x) => ({ over: () => this.setState({ peek: x }), out: () => this.setState({ peek: null }) })
    /** Changes one of the five colors of your own theme, starting from the one on screen. */
    own(k, hex) {
      const c = colorsOf(this.state.look),
        five = { bg: c.bg, ink: c.ink, you: c.you, orig: c.orig, bar: c.bar, [k]: hex }
      this.dress({ scheme: 'mine', mine: theme(five.bg, five.ink, five.you, five.orig, five.bar) })
    }
    tone(c = colorsOf(this.state.look)) {
      const { pick, slot } = this.state
      return fromHsl(pick) === c[slot] ? pick : toHsl(c[slot])
    }
    tint(x) {
      const pick = { ...this.tone(), ...x }
      this.setState({ pick, hex: null })
      this.own(this.state.slot, fromHsl(pick))
    }

    /** Everything the color and type panes show. */
    wardrobe(look, c, has) {
      const { slot, hex, looks } = this.state,
        pick = this.tone(c),
        open = looks || has('color') || has('type'),
        pair = pairName(look),
        on = (yes) => ({
          on: yes,
          ring: yes ? 'var(--ink)' : 'transparent',
          bg: yes ? 'var(--ink)' : 'transparent',
          fg: yes ? 'var(--bg)' : 'var(--ink)',
        }),
        css = (f, k) => ({ [k + 'f']: f.family, [k + 's']: f.size, [k + 'w']: f.weight, [k + 'x']: f.width })
      if (!open) return {}
      const words = (k) =>
          LOOKS[k]
            .of(look)
            .map(([v, about]) => ({ ...this.tog(v, LOOKS[k].now(look) === v, () => this.run(`${k} ${v}`)), about })),
        options = (k) => LOOKS[k].of(look).map(([v, label]) => ({ v, label }))
      const five = [
        ['bg', 'screen'],
        ['ink', 'text'],
        ['you', 'you'],
        ['orig', 'original'],
        ['bar', 'frames'],
      ].map(([k, label]) => {
        const v = c[k],
          n = k === 'bg' ? null : k === 'bar' ? contrast(c.onbar, v) : contrast(v, c.bg),
          dim = n != null && n < 4.5,
          alike = !dim && k === 'orig' && apart(c.orig, c.you) < 0.12
        return {
          ...on(slot === k),
          label,
          color: v,
          hex: hex?.[0] === k ? hex[1] : v,
          aria: `${label} color as text`,
          note: alike ? 'alike' : n == null ? '' : n.toFixed(1) + ':1',
          why: alike
            ? 'Too close to your own color to tell the two apart'
            : 'Contrast with what it sits on. 4.5:1 or more is easy to read.',
          dim,
          fine: !dim,
          tone: alike ? 'var(--you)' : 'var(--dim)',
          pick: () => this.setState({ slot: k, pick: toHsl(v), hex: null }),
          fix: () => {
            const now = readable(v, c.bg)
            this.setState({ slot: k, pick: toHsl(now) })
            this.own(k, now)
          },
          done: () => this.setState({ hex: null }),
          typed: (e) => {
            const t = e.target.value,
              m = /^#?([0-9a-f]{6})$/i.exec(t.trim()),
              now = m && '#' + m[1].toUpperCase()
            this.setState({ slot: k, hex: m ? null : [k, t], ...(m ? { pick: toHsl(now) } : {}) })
            if (m) this.own(k, now)
          },
        }
      })
      const drag = (read) => (e) => {
        const q = e.currentTarget.getBoundingClientRect(),
          go = (ev) =>
            this.tint(
              read(clamp((ev.clientX - q.left) / q.width, 0, 0.999), clamp((ev.clientY - q.top) / q.height, 0, 1)),
            )
        if (this.second(e)) return
        go(e)
        this.hold(e, (dx, dy, ev) => go(ev))
      }
      const line = 'theme ' + [c.bg, c.ink, c.you, c.orig, c.bar].join(' ').toLowerCase()
      return {
        themes: [...THEMES, ['mine', 'your own colors']].map(([k, mood]) => {
          const own = k === 'mine',
            v = own ? look.mine || c : SCHEMES[k],
            yes = look.scheme === k
          return {
            name: own && !look.mine ? '+ mine' : k,
            mood,
            on: yes,
            ring: yes ? 'var(--ink)' : 'transparent',
            b: v.bg,
            i: v.ink,
            y: v.you,
            o: v.orig,
            f: v.bar,
            t: v.onbar,
            l: v.line,
            go: () => (own && !look.mine ? this.own('bg', c.bg) : this.run('theme ' + k)),
            ...this.hover(own && !look.mine ? {} : { scheme: k }),
          }
        }),
        pairs: Object.entries(PAIRS).map(([k, [t, b, about]]) => ({
          name: k,
          about,
          ...on(pair === k),
          ...css(faceOf(t, 'title'), 't'),
          ...css(faceOf(b, 'text'), 'b'),
          go: () => this.run('font ' + k),
          ...this.hover(pairOf(k)),
        })),
        pairNow: pair ? PAIRS[pair][2] : 'your own pair',
        titleFaces: options('titles'),
        textFaces: options('text'),
        titlesNow: look.titles,
        textNow: look.text,
        setTitles: (e) => this.run('titles ' + e.target.value),
        setText: (e) => this.run('text ' + e.target.value),
        dithers: words('dither'),
        dots: words('dots'),
        scans: words('scan'),
        five,
        lamps: has('color') ? this.cv('lamps', (el) => paintLamps(el, pick, 36, 12)) : null,
        strong: has('color') ? this.cv('lamps2', (el) => paintLamps(el, pick, 24, 1)) : null,
        markX: (pick.h / 360) * 100 + '%',
        markY: (1 - pick.l) * 100 + '%',
        markS: pick.s * 100 + '%',
        slotName: five.find((q) => q.on).label,
        grabLamps: drag((h, l) => ({ h: h * 360, l: clamp(1 - l, 0, 1) })),
        grabStrong: drag((q) => ({ s: q })),
        lampKey: (e) => {
          const q = {
            ArrowLeft: { h: (pick.h + 355) % 360 },
            ArrowRight: { h: (pick.h + 5) % 360 },
            ArrowUp: { l: clamp(pick.l + 0.02, 0, 1) },
            ArrowDown: { l: clamp(pick.l - 0.02, 0, 1) },
          }[e.key]
          if (q) {
            e.preventDefault()
            e.stopPropagation()
            this.tint(q)
          }
        },
        strongKey: (e) => {
          const n = { ArrowLeft: -0.04, ArrowRight: 0.04 }[e.key]
          if (n) {
            e.preventDefault()
            e.stopPropagation()
            this.tint({ s: clamp(pick.s + n, 0, 1) })
          }
        },
        themeLine: line,
        copyTheme: async () => {
          try {
            await navigator.clipboard.writeText(line)
            this.say('copied ' + line)
          } catch {
            this.say('this window may not copy: select the line instead', 1)
          }
        },
      }
    }

    /* the chain */
    add(type, slot = BLOCKS[type].send ? 's:' + this.state.d.sends.length : 'c:' + this.state.d.chain.length) {
      const b = make(
        type,
        type === 'comp' ? { threshold: -20 } : {},
        type === 'verb'
          ? { sync: { pre: '1/64' } }
          : type === 'echo'
            ? { sync: { time: '1/4' } }
            : type === 'split'
              ? {
                  lanes: [
                    [],
                    [
                      make(
                        'comp',
                        { style: 'fet', threshold: -34, ratio: 12, attack: 1, release: 50, makeup: 8 },
                        { tag: 'crush' },
                      ),
                    ],
                  ],
                }
              : type === 'eq'
                ? { bands: [] }
                : {},
      )
      if (b.sync.time) b.v.time = noteMs(b.sync.time, this.state.bpm)
      if (b.sync.pre) b.v.pre = noteMs(b.sync.pre, this.state.bpm)
      const [lane, i] = slot.split(':')
      const d = copy(this.state.d)
      laneOf(d, lane).splice(+i, 0, b)
      const now = index(d),
        left = now[now.findIndex((y) => y.b.id === b.id) - 1]
      this.setState({ sel: b.id, menu: null, band: 0 })
      this.commit(d, `add ${NAME[type]}${+i && left ? ' after ' + left.name : ''}`)
    }
    remove(id) {
      const x = index(this.state.d).find((y) => y.b.id === id)
      if (!x?.lane) return
      const d = copy(this.state.d),
        l = laneOf(d, x.lane)
      l.splice(x.i, 1)
      const rest = index(d)
      this.setState({ sel: this.state.sel === id ? (rest[Math.max(0, x.i - 1)] || rest[0]).b.id : this.state.sel })
      this.commit(d, 'rm ' + x.name)
    }
    flip(id, k) {
      const x = index(this.state.d).find((y) => y.b.id === id)
      this.edit((k === 'on' ? 'bypass ' : 'lock ') + x.name, (d, ix) => {
        const b = ix.find((y) => y.b.id === id).b
        b[k] = !b[k]
      })
    }
    twin(id) {
      const x = index(this.state.d).find((y) => y.b.id === id)
      if (x.lane) this.edit('dup ' + x.name, (d) => laneOf(d, x.lane).splice(x.i + 1, 0, { ...copy(x.b), id: newId() }))
    }
    move(id, slot) {
      const d = copy(this.state.d),
        x = index(d).find((y) => y.b.id === id)
      let [lane, i] = slot.split(':')
      i = +i
      if (!x.lane || lane.startsWith(id + '.')) return
      const from = laneOf(d, x.lane),
        to = laneOf(d, lane)
      if (from === to && (i === x.i || i === x.i + 1)) return
      from.splice(x.i, 1)
      if (from === to && i > x.i) i--
      to.splice(i, 0, x.b)
      this.commit(d, `mv ${x.name} ${i + 1}`)
    }
    /** Puts a block on a lane of its own, with the untouched voice beside it. */
    beside(id) {
      const x = index(this.state.d).find((y) => y.b.id === id)
      if (x.lane !== 'c' || x.b.type === 'split') return this.say('split: pick a block that is in the main line', 1)
      this.edit('split ' + x.name, (d) => {
        const b = d.chain[x.i]
        d.chain[x.i] = make('split', { b: -6 }, { tag: b.tag || 'beside', lanes: [[], [b]] })
      })
    }
    route(r) {
      this.past.push(this.state.d)
      const d = build(r, this.state.bpm)
      this.setState({ d, sel: d.chain[Math.min(1, d.chain.length - 1)].id, band: 0 })
      this.advise(20)
    }
    back(k) {
      const to = copy(k.d),
        ix = index(to)
      this.setState({ sel: (ix.find((x) => x.b.id === this.state.sel) || ix[0]).b.id, band: 0 })
      this.commit(to, `take ${k.n}`)
    }
    tempo(bpm) {
      const d = copy(this.state.d)
      for (const x of index(d))
        for (const [k, n] of Object.entries(x.b.sync))
          if (n) x.b.v[k] = clamp(noteMs(n, bpm), paramOf(x.b.type, k).a, paramOf(x.b.type, k).b)
      this.setState({ bpm })
      this.commit(d, 'bpm ' + bpm.toFixed(0))
    }
    carry = (e, id) => {
      this.setState({ sel: id, band: 0 })
      if (e.button) return
      const root = this.root
      this.hold(
        e,
        (dx, dy, ev) => {
          let best = null
          root.querySelectorAll('[data-slot]').forEach((el) => {
            const q = el.getBoundingClientRect(),
              far = Math.hypot(ev.clientX - q.left - q.width / 2, (ev.clientY - q.top - q.height / 2) * 1.4)
            if (!best || far < best.far) best = { far, slot: el.getAttribute('data-slot') }
          })
          this.setState({ drag: { id, slot: best?.slot } })
        },
        (moved) => {
          const g = this.state.drag
          this.setState({ drag: null })
          if (moved && g?.slot) this.move(id, g.slot)
        },
      )
    }
    keys = (e) => {
      const t = e.target.localName
      if (t === 'input' || t === 'select' || e.metaKey || e.ctrlKey) return
      const ix = index(this.state.d),
        i = ix.findIndex((x) => x.b.id === this.state.sel),
        go = (n) => this.show({ sel: ix[(i + n + ix.length) % ix.length].b.id, band: 0 }),
        k = e.key
      const act = {
        m: () => this.match(),
        b: () => this.flip(this.state.sel, 'on'),
        l: () => this.flip(this.state.sel, 'lock'),
        ']': () => go(1),
        '[': () => go(-1),
        '/': () => this.prefill(''),
        p: () => this.pipe(),
        ':': () => this.prefill(''),
        u: this.undo,
        Escape: () => this.setState({ menu: null, looks: false, cmd: null, peek: null }),
        a: () => this.run('hear ' + (this.state.ear === 'original' ? 'you' : 'original')),
        r: this.redo,
        1: () => this.run('layout bench'),
        2: () => this.run('layout focus'),
        3: () => this.run('layout review'),
        4: () => this.run('layout console'),
        5: () => this.run('layout library'),
        6: () => this.run('layout look'),
        t: () => this.prefill('theme '),
        f: () => this.prefill('font '),
      }[k]
      if (k === ' ' && t !== 'button') {
        e.preventDefault()
        return this.play()
      }
      if (act) {
        e.preventDefault()
        act()
      }
    }

    /* ---------- what each pane shows ---------- */
    knob(x, p, rec) {
      const { b, name } = x,
        u = toU(p, b.v[p.k]),
        want = rec && !b.lock && Math.abs(toU(p, rec.v[p.k]) - u) > 0.012 ? toU(p, rec.v[p.k]) : null,
        label = p.label.replace(/ /g, '-'),
        line = (q) => `${name} ${label} ${this.text(q, p)}`
      const nudge = (n) => this.edit(null, (d, ix) => this.nudge(ix.find((y) => y.b.id === b.id).b, p, n))
      return {
        ...dial(u, want),
        u,
        want01: want,
        label: p.label,
        value: p.note && b.sync[p.k] ? b.sync[p.k] : show(p, b.v[p.k]),
        aria: `${name} ${p.label}`,
        now: Math.round(u * 100),
        off: want != null,
        target:
          want == null ? '' : '→ ' + (p.note && rec.sync[p.k] && b.sync[p.k] ? rec.sync[p.k] : show(p, rec.v[p.k])),
        unit: !p.note ? '' : b.sync[p.k] ? '= ' + show(p, b.v[p.k]) : 'sync',
        hint: want == null ? '' : 'meek would pick ' + (p.note && rec.sync[p.k] ? rec.sync[p.k] : show(p, rec.v[p.k])),
        grab: (e) => {
          const far = this.travel(e),
            [go, end] = this.turn(b.id, (q, by) => this.setParam(q, p, u + by), line)
          this.hold(e, (...a) => go(far(...a)), end)
        },
        take: () => {
          if (rec)
            this.edit(line(rec), (d, ix) => {
              const q = ix.find((y) => y.b.id === b.id).b
              q.v[p.k] = rec.v[p.k]
              if (rec.sync[p.k]) q.sync[p.k] = rec.sync[p.k]
            })
        },
        key: (e) => {
          const n = {
            ArrowUp: 0.02,
            ArrowRight: 0.02,
            ArrowDown: -0.02,
            ArrowLeft: -0.02,
            PageUp: 0.1,
            PageDown: -0.1,
          }[e.key]
          if (n) {
            e.preventDefault()
            nudge(n)
          } else if (e.key === 'Enter') this.prefill(line(b))
        },
        wheel: (e) => nudge(e.deltaY < 0 ? 0.015 : -0.015),
        step: (n) => {
          const q = stepped(b, n, (q, by) => this.nudge(q, p, by), line)
          if (q)
            this.edit(line(q), (d, ix) => Object.assign(ix.find((y) => y.b.id === b.id).b, { v: q.v, sync: q.sync }))
        },
        type: () => this.prefill(line(b)),
        swap: () => {
          const note = nearNote(b.v[p.k], this.state.bpm)
          this.edit(`${name} ${label} ${b.sync[p.k] ? show(p, b.v[p.k]).replace(' ', '') : note}`, (d, ix) => {
            const q = ix.find((y) => y.b.id === b.id).b
            if (q.sync[p.k]) delete q.sync[p.k]
            else {
              q.sync[p.k] = note
              q.v[p.k] = noteMs(note, this.state.bpm)
            }
          })
        },
      }
    }
    /** One number of an EQ band as a knob. */
    bandKnob({ b, name }, i, k, label, value, line) {
      const p = BAND[k],
        u = toU(p, b.bands[i][k]),
        put = (q, by) => (q.bands[i][k] = fromU(p, u + by)),
        step = (n) => {
          const q = stepped(b, n, put, (q) => line(q.bands[i], i))
          if (q) this.edit(line(q.bands[i], i), (d, ix) => (ix.find((y) => y.b.id === b.id).b.bands = q.bands))
        },
        type = () => this.prefill(line(b.bands[i], i), false, { f: 2, g: 3 }[k])
      return {
        u,
        want01: null,
        label,
        value,
        aria: `${name} band ${i + 1} ${label}`,
        target: '',
        unit: '',
        step,
        grab: (e) => {
          const far = this.travel(e),
            [go, end] = this.turn(b.id, put, (q) => line(q.bands[i], i))
          this.hold(e, (...a) => go(far(...a)), end)
        },
        key: (e) => {
          const n = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 10, PageDown: -10 }[e.key]
          if (n) {
            e.preventDefault()
            step(n)
          } else if (e.key === 'Enter') type()
        },
        type,
      }
    }
    editor(st, seen, ix, rec, cmp) {
      const { sel, band: at, part, bpm } = this.state,
        x = ix.find((y) => y.b.id === sel) || ix[0],
        { b, name } = x,
        def = BLOCKS[b.type],
        r = rec && index(rec).find((y) => y.b.id === b.id)?.b,
        list = WORDS.map((w, i) => i).filter((i) => part === 'song' || WORDS[i].name === part)
      const out = {
        name,
        jp: JP[b.type],
        title: def.name,
        tag: b.tag,
        code: 'MK-' + String(ix.indexOf(x) + 1).padStart(2, '0'),
        isEq: b.type === 'eq',
        plain: b.type !== 'eq',
        on: b.on,
        onLabel: b.on ? 'turn off' : 'turn on',
        lockLabel: b.lock ? 'unlock' : 'lock',
        locked: b.lock,
        moves: !!x.lane,
        slots: x.lane && [`${x.lane}:${x.i}`, `${x.lane}:${x.i + 1}`],
        shift: (n) => this.move(b.id, `${x.lane}:${clamp(x.i + n, 0, laneOf(this.state.d, x.lane).length)}`),
        flip: () => this.flip(b.id, 'on'),
        lock: () => this.flip(b.id, 'lock'),
        twin: () => this.twin(b.id),
        beside: () => this.beside(b.id),
        canSplit: x.lane === 'c' && b.type !== 'split',
        drop: () => this.remove(b.id),
        match: () => this.match(b.id),
        styles: [],
        knobs: [],
        nodes: [],
        bands: [],
        marks: [],
        hasStyles: false,
      }
      out.about = [b.tag, def.about].filter(Boolean).join(', ')
      out.dbl = () => {}
      out.more = []
      out.third =
        b.type === 'eq'
          ? 'this EQ'
          : b.type === 'comp' || b.type === 'gate'
            ? 'taken off'
            : b.type === 'deess'
              ? 'where it works'
              : def.shows === 'time'
                ? 'the word'
                : 'words'
      out.alt = {
        tone: `The voice from low to high, yours against the original, with ${name} drawn on top`,
        words: `Word by word: what goes into ${name}, what comes out, and the original`,
        time: 'One word and what follows it, on the beat of the song',
      }[def.shows]
      for (const p of def.params)
        if (p.of) {
          out.hasStyles = true
          out.styles = p.of.map((s) => ({
            label: s,
            on: b.v[p.k] === s,
            bg: b.v[p.k] === s ? 'var(--ink)' : 'transparent',
            fg: b.v[p.k] === s ? 'var(--bg)' : 'var(--dim)',
            pick: () => this.edit(`${name} style ${s}`, (d, i2) => (i2.find((y) => y.b.id === b.id).b.v[p.k] = s)),
          }))
        } else if (b.type !== 'eq') out.knobs.push(this.knob(x, p, r))
      const ref = ORIGINAL[part],
        mine = centred(st.S)
      out.axis = []
      if (def.shows === 'tone') {
        const c = b.type === 'eq' ? eqCurve(b) : null
        out.ref = this.cv('plot', (s) =>
          paintTone(s, {
            yours: mine,
            orig: ref.shape,
            eq: c,
            want: r && !b.lock && b.type === 'eq' ? eqCurve(r) : null,
            mark: b.type === 'deess' ? (f) => (b.v.range / 18) * hump(f, b.v.freq, 0.35) : null,
          }),
        )
        out.axis = [100, 1000, 10000].map((f) => ({
          left: (xOf(f) * 100).toFixed(2) + '%',
          label: f >= 1000 ? f / 1000 + 'k' : f,
        }))
        if (b.type === 'eq') {
          const hz = (e, el) => {
            const q = el.getBoundingClientRect()
            return [
              clamp(fOf((e.clientX - q.left) / q.width), 20, 20000),
              clamp(GAIN - ((e.clientY - q.top) / q.height) * 2 * GAIN, -18, 18),
            ]
          }
          out.dbl = (e) => {
            const [f, g] = hz(e, e.currentTarget)
            this.edit(
              `${name} + ${f > 9000 ? 'highshelf' : 'bell'} ${fmtHz(f).replace(/ |Hz/g, '')} ${sign(g)} q1.0`,
              (d, i2) => i2.find((y) => y.b.id === b.id).b.bands.push(band(f > 9000 ? 'highshelf' : 'bell', f, g, 1)),
            )
            this.setState({ band: b.bands.length })
          }
          const line = (q, i) => bandLine(name, i, q)
          out.nodes = b.bands.map((q, i) => ({
            here: i === at,
            on: !!q.on,
            n: i + 1,
            left: (xOf(q.f) * 100).toFixed(2) + '%',
            top: (gainY(flat(q) ? 0 : clamp(q.g, -17, 17)) * 100).toFixed(2) + '%',
            bg: i === at ? 'var(--ink)' : 'var(--bg)',
            fg: i === at ? 'var(--bg)' : 'var(--ink)',
            shade: q.on ? 1 : 0.4,
            aria: `Band ${i + 1}: ${TYPES[q.t]}, ${fmtHz(q.f)}, ${sign(q.g)} dB`,
            tip: i === at ? `${fmtHz(q.f)}  ${flat(q) ? '' : sign(q.g) + ' dB  '}Q ${q.q.toFixed(2)}` : '',
            grab: (e) => {
              if (this.second(e)) return
              this.setState({ band: i })
              const box = e.currentTarget.parentElement,
                { left, top, width, height } = box.getBoundingClientRect(),
                /* a finger is rarely on the middle of a point, which would jump there */
                under = (dx, dy, ev) =>
                  e.pointerType === 'touch'
                    ? { clientX: left + xOf(q.f) * width + dx, clientY: top + gainY(q.g) * height + dy }
                    : ev
              const [go, end] = this.turn(
                b.id,
                (z, f, g) => {
                  z.bands[i].f = f
                  if (!flat(z.bands[i])) z.bands[i].g = g
                },
                (z) => line(z.bands[i], i),
              )
              this.hold(
                e,
                (dx, dy, ev) => {
                  const [f, g] = hz(under(dx, dy, ev), box)
                  go(f, ev.shiftKey ? q.g : g)
                },
                end,
              )
            },
            wheel: (e) => {
              e.preventDefault?.()
              const k = e.deltaY < 0 ? 1.08 : 0.926
              this.setState({ band: i })
              this.edit(null, (d, i2) => {
                const z = i2.find((y) => y.b.id === b.id).b.bands[i]
                z.q = clamp(z.q * k, 0.1, 12)
              })
            },
            key: (e) => {
              const s = { ArrowUp: [0, 0.5], ArrowDown: [0, -0.5], ArrowRight: [1.03, 0], ArrowLeft: [0.97, 0] }[e.key]
              if (e.key === 'Backspace' || e.key === 'Delete') {
                e.preventDefault()
                e.stopPropagation()
                return this.edit(`${name} - ${i + 1}`, (d, i2) => i2.find((y) => y.b.id === b.id).b.bands.splice(i, 1))
              }
              if (!s) return
              e.preventDefault()
              this.edit(null, (d, i2) => {
                const z = i2.find((y) => y.b.id === b.id).b.bands[i]
                if (s[0]) z.f = clamp(z.f * s[0], 20, 20000)
                z.g = clamp(z.g + s[1], -18, 18)
              })
            },
          }))
          out.bands = b.bands.map((q, i) => {
            const cell = (k, text) => ({
              text,
              grab: (e) => {
                if (this.second(e)) return
                const u = toU(BAND[k], q[k])
                this.setState({ band: i })
                const [go, end] = this.turn(
                  b.id,
                  (z, dx) => (z.bands[i][k] = fromU(BAND[k], u + dx / 320)),
                  (z) => line(z.bands[i], i),
                )
                this.hold(e, (dx, dy) => go(dx - dy), end)
              },
            })
            return {
              here: i === at,
              on: !!q.on,
              n: i + 1,
              ring: i === at ? 'var(--ink)' : 'transparent',
              edge: q.on ? 'var(--bar)' : 'var(--dim)',
              shade: q.on ? 1 : 0.6,
              pick: () => this.setState({ band: i }),
              type: q.t,
              types: Object.entries(TYPES).map(([v, label]) => ({ v, label })),
              setType: (e) => {
                const t = e.target.value
                this.edit(`${name} ${i + 1} ${t}`, (d, i2) => (i2.find((y) => y.b.id === b.id).b.bands[i].t = t))
              },
              f: cell('f', fmtHz(q.f)),
              g: cell('g', flat(q) ? '-' : sign(q.g) + ' dB'),
              q: cell('q', q.q.toFixed(2)),
              dyn: q.dyn ? 'dynamic' : 'static',
              setDyn: () =>
                this.edit(`${name} ${i + 1} ${q.dyn ? 'static' : 'dynamic'}`, (d, i2) => {
                  const z = i2.find((y) => y.b.id === b.id).b.bands[i]
                  z.dyn = !z.dyn
                }),
              onLabel: q.on ? 'on' : 'off',
              flip: () =>
                this.edit(`${name} ${i + 1} ${q.on ? 'off' : 'on'}`, (d, i2) => {
                  const z = i2.find((y) => y.b.id === b.id).b.bands[i]
                  z.on = !z.on
                }),
              drop: () =>
                this.edit(`${name} - ${i + 1}`, (d, i2) => i2.find((y) => y.b.id === b.id).b.bands.splice(i, 1)),
            }
          })
          out.dials = !b.bands[at]
            ? []
            : [
                ['f', 'frequency'],
                ['g', 'gain'],
                ['q', 'q'],
              ]
                .filter(([k]) => k !== 'g' || !flat(b.bands[at]))
                .map(([k, label]) => this.bandKnob(x, at, k, label, out.bands[at][k].text, line))
          const free = (t, f, g, k) => () => {
            this.setState({ band: b.bands.length })
            this.edit(`${name} + ${t} ${fmtHz(f).replace(/ |Hz/g, '')} ${sign(g)} q${k}`, (d, i2) =>
              i2.find((y) => y.b.id === b.id).b.bands.push(band(t, f, g, k)),
            )
          }
          out.more = [
            ['bell', free('bell', 1000, 0, 1)],
            ['shelf', free('highshelf', 8000, 0, 0.7)],
            ['low cut', free('lowcut', 80, 0, 0.71)],
            ['notch', free('notch', 3000, 0, 4)],
          ].map(([label, go]) => ({ label: '+ ' + label, go }))
        }
      } else if (def.shows === 'words') {
        const m = seen[b.id],
          into = m?.into || st.L,
          after = b.type === 'comp' && m ? into.map((v, i) => v - m.gr[i] + b.v.makeup) : st.L,
          bend =
            b.type === 'comp'
              ? (v) =>
                  blend([
                    [
                      v - over(v - b.v.threshold, b.v.knee * STYLE[b.v.style][0]) * (1 - 1 / b.v.ratio) + b.v.makeup,
                      b.v.mix / 100,
                    ],
                    [v, 1 - b.v.mix / 100],
                  ])
              : b.type === 'drive'
                ? (v) => v + (1 - Math.exp(-b.v.drive / 9)) * Math.min(0, -(v + 26) * 0.45) + b.v.out
                : b.type === 'gate'
                  ? (v) => (v < b.v.threshold ? v - b.v.range : v)
                  : (v) => v + (b.type === 'out' ? b.v.level : 0)
        const shift = mean(ORIGINAL.st.L) - mean(after)
        out.ref = this.cv('plot', (s) =>
          paintWords(s, {
            into,
            out: after,
            orig: ORIGINAL.st.L.map((v) => v - (b.type === 'out' ? 0 : shift)),
            gr: m?.gr,
            threshold: b.type === 'comp' || b.type === 'gate' ? b.v.threshold : null,
            bend,
            list,
            now: this.state.playing ? WORDS.findIndex((w) => this.state.at >= w.t && this.state.at <= w.t + w.d) : -1,
          }),
        )
        if (b.type === 'comp')
          out.marks = [
            {
              top: ((b.v.threshold / -44) * 100).toFixed(2) + '%',
              label: show(paramOf('comp', 'threshold'), b.v.threshold),
              grab: (e) => {
                const h = e.currentTarget.parentElement.clientHeight,
                  v0 = b.v.threshold,
                  [go, end] = this.turn(
                    b.id,
                    (z, dy) => (z.v.threshold = clamp(v0 - (dy / h) * 44, -48, 0)),
                    (z, n) => `${n} threshold ${z.v.threshold.toFixed(1)}db`,
                  )
                this.hold(e, (dx, dy) => go(dy), end)
              },
            },
          ]
      } else {
        out.ref = this.cv('plot', (s) =>
          paintTime(s, {
            verbs: st.tails,
            taps: st.taps,
            copies: st.copies,
            orig: [ORIGINAL.d.sends[0], ORIGINAL.d.sends[1]],
            bpm,
            solo: b.type,
          }),
        )
        const k = b.type === 'verb' ? 'pre' : b.type === 'echo' ? 'time' : 'delay',
          p = paramOf(b.type, k)
        out.axis = [1, 2, 3, 4, 5]
          .map((i) => ({ left: (((i * 60) / bpm / FADE) * 100).toFixed(2) + '%', label: i + '/4' }))
          .filter((a) => parseFloat(a.left) < 97)
        out.sides = [
          {
            left: (((b.v[k] / 1000 + (b.type === 'verb' ? 0.085 : 0)) / FADE) * 100).toFixed(2) + '%',
            label: p.label + ' ' + (b.sync[k] || show(p, b.v[k])),
            k: p.label,
            grab: (e) => {
              const w = e.currentTarget.parentElement.clientWidth,
                v0 = b.v[k],
                [go, end] = this.turn(
                  b.id,
                  (z, dx) => this.setParam(z, p, toU(p, clamp(v0 + (dx / w) * FADE * 1000, p.a, p.b))),
                  (z, n) => `${n} ${p.label} ${this.text(z, p)}`,
                )
              this.hold(e, (dx) => go(dx), end)
            },
          },
        ]
      }
      out.sides ||= []
      /* the legend steps aside when the flag is dragged up to it */ out.keyLeft = out.marks.length
        ? `clamp(8px, (38px - ${parseFloat(out.marks[0].top)}cqh) * 99, 8ch + 26px)`
        : '8px'
      return out
    }
    readings(cmp, ix) {
      const { care, near } = this.state,
        unit = (r, v) =>
          v == null
            ? ''
            : r.unit === 'ms'
              ? v.toFixed(0)
              : r.unit === '%'
                ? v.toFixed(0)
                : r.unit === 's'
                  ? v.toFixed(2)
                  : v.toFixed(1)
      return cmp.rows.map((r) => {
        const n = r.none ? 1 : clamp((r.k === 'tone' ? r.yours : r.d) / (r.off * NEAR[near]) / 6, -1, 1),
          miss = !r.ok && FIX[r.k] && !ix.some((x) => x.b.type === FIX[r.k] && x.b.on) ? FIX[r.k] : null
        return {
          lean: r.none ? -1 : n,
          ok: r.ok,
          none: r.none,
          quiet: !care[r.group],
          label: r.label,
          unit: r.unit,
          yours: r.none ? 'none' : unit(r, r.yours),
          theirs: r.k === 'tone' ? '' : unit(r, r.theirs),
          left: (r.none ? 0 : n < 0 ? 50 + 50 * n : 50) + '%',
          width: (r.none ? 50 : Math.max(2, Math.abs(n) * 50)) + '%',
          color: r.ok ? 'var(--ink)' : 'var(--you)',
          mark: r.ok ? '=' : r.none || r.d < 0 ? '<' : '>',
          fade: care[r.group] ? 1 : 0.4,
          fix: miss ? '+ ' + NAME[miss] : '',
          needs: !!miss,
          bar: !miss,
          add: () => this.add(miss),
        }
      })
    }
    suggest(ix) {
      const { d, rec, skip, part, near } = this.state
      if (!rec) return []
      const want = index(rec),
        left = [],
        out = [],
        put = (at, x) => {
          const one = copy(at),
            b = index(one).find((y) => y.b.id === x.b.id).b
          Object.assign(b, { v: copy(x.r.v), sync: copy(x.r.sync), ...(x.r.bands ? { bands: copy(x.r.bands) } : {}) })
          return one
        }
      for (const x of ix) {
        const r = want.find((y) => y.b.id === x.b.id)?.b
        if (!r || x.b.lock || !x.b.on || skip[x.b.id]) continue
        const lines = changes({ ...x.b, on: 1, lock: 0 }, { ...r, on: 1, lock: 0 }).map(([k, was, now]) => ({
          k,
          was,
          now,
          arrow: was && now ? '→' : now ? '+' : '-',
        }))
        if (lines.length) left.push({ ...x, r, lines })
      }
      let at = d,
        now = this.score(d)
      while (left.length) {
        const best = left
            .map((x) => {
              const one = put(at, x)
              return { x, one, to: this.score(one) }
            })
            .reduce((a, b) => (b.to > a.to ? b : a)),
          { x } = best,
          up = Math.round(100 * best.to) - Math.round(100 * now)
        left.splice(left.indexOf(x), 1)
        out.push({
          id: x.b.id,
          name: x.name,
          tag: x.b.tag || BLOCKS[x.b.type].name.toLowerCase(),
          jp: JP[x.b.type],
          gain: up > 0 ? `${Math.round(100 * now)} → ${Math.round(100 * best.to)} %` : 'fine-tuning',
          lines: x.lines,
          ring: this.state.sel === x.b.id ? 'var(--ink)' : 'transparent',
          pick: () => this.setState({ sel: x.b.id, band: 0 }),
          take: () => this.commit(put(d, x), 'match ' + x.name),
          keep: () => {
            this.setState({ skip: { ...skip, [x.b.id]: 1 } })
            this.say(`keep ${x.name}`)
          },
        })
        at = best.one
        now = best.to
      }
      const seen = {}
      for (const r of this.left(rec))
        if (r.add && !seen[r.add] && !skip['+' + r.add]) {
          seen[r.add] = 1
          const t = r.add
          out.push({
            id: '+' + t,
            name: 'add ' + NAME[t],
            tag: BLOCKS[t].about,
            jp: JP[t],
            gain: 'new block',
            lines: [{ k: r.label, was: '', now: 'nothing in your chain changes this', arrow: '' }],
            ring: 'transparent',
            pick: () => {},
            take: () => this.add(t),
            keep: () => this.setState({ skip: { ...skip, ['+' + t]: 1 } }),
          })
        }
      return out
    }
    tog(label, on, go) {
      return { label, on, bg: on ? 'var(--ink)' : 'transparent', fg: on ? 'var(--bg)' : 'var(--dim)', go }
    }
    setPane(id, fn) {
      const rows = copy(this.state.rows)
      for (const r of rows)
        for (const c of r.cols)
          for (let i = 0; i < c.panes.length; i++)
            if (c.panes[i].id === id) {
              fn({ rows, r, c, i, p: c.panes[i] })
              this.setState({ rows: rows.filter((q) => q.cols.length).map((q) => q) })
              return
            }
    }

    renderVals() {
      this.paints = {}
      this.draw()
      const s = this.state,
        { d, rec, part, near, care, bpm, rows, cmd } = s,
        ix = index(d),
        seen = {},
        st = play(d, (b, m) => (seen[b.id] = m)),
        mine = read(st, part, d.auto),
        cmp = compare(mine, part, near),
        score = total(cmp.rows, care),
        x = ix.find((y) => y.b.id === s.sel) || ix[0],
        pct = Math.round(100 * score)
      const all = cmd == null ? [] : this.hints(cmd),
        lit = cmd == null ? 0 : this.lit(cmd, all),
        first = clamp(lit - 4, 0, Math.max(0, all.length - 8)),
        hints = all.slice(first, first + 8),
        kind = cmd != null && this.lists(cmd) && LOOKS[cmd.split(/\s+/)[0]],
        look = (this.look = { ...s.look, ...s.peek, ...(kind && all[lit] ? kind.set(all[lit][0].split(' ')[1]) : {}) }),
        c = colorsOf(look),
        tf = faceOf(look.titles, 'title'),
        bf = faceOf(look.text, 'text')
      const has = (t) =>
          START.panes?.includes(t) ||
          START.all ||
          rows.some((r) => r.cols.some((q) => q.panes.some((p) => p.type === t))),
        stamp = (b, key = 'st' + b.id) => this.cv(key, (z) => paintStamp(z, b, seen[b.id], bpm))
      const card = (q) => {
        const b = q.b,
          on = b.id === s.sel
        return {
          id: b.id,
          on: !!b.on,
          carried: s.drag?.id === b.id,
          name: q.name,
          jp: JP[b.type],
          tag: b.tag || BLOCKS[b.type].name.toLowerCase(),
          sum: brief(b),
          word: lamp(b, cmp),
          ref: stamp(b),
          here: on,
          ring: on ? 'var(--ink)' : 'transparent',
          edge: b.on ? 'var(--bar)' : 'var(--line)',
          fg: b.on ? 'var(--on-bar)' : 'var(--ink)',
          shade: s.drag?.id === b.id ? 0.35 : 1,
          light: b.on ? 'var(--on-bar)' : 'transparent',
          locked: b.lock,
          grab: (e) => this.carry(e, b.id),
          pick: () => this.setState({ sel: b.id, band: 0 }),
          flip: () => this.flip(b.id, 'on'),
          aria: `${q.name}, ${brief(b)}${b.on ? '' : ', off'}`,
          power: `Turn ${q.name} ${b.on ? 'off' : 'on'}`,
        }
      }
      const slot = (key) => ({
        slot: key,
        hot: s.drag?.slot === key ? 'var(--you)' : 'transparent',
        mark: s.drag?.slot === key ? 'var(--bg)' : 'var(--dim)',
        open: (e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            z = this.root.getBoundingClientRect()
          this.setState({
            menu: {
              slot: key,
              x: clamp(r.left - z.left - 20, 8, z.width - 396),
              y: Math.min(r.bottom - z.top + 6, z.height - 330),
            },
          })
        },
      })
      const chain = d.chain.map((b, i) => {
        const q = ix.find((y) => y.b.id === b.id)
        return {
          ...card(q),
          gap: slot('c:' + i),
          one: b.type !== 'split',
          many: b.type === 'split',
          lanes: (b.lanes || []).map((l, n) => ({
            label: n ? 'b' : 'a',
            dry: !l.length,
            items: l.map((y, j) => ({ ...card(ix.find((k) => k.b.id === y.id)), gap: slot(`${b.id}.${n}:${j}`) })),
            end: slot(`${b.id}.${n}:${l.length}`),
            level: show(paramOf('split', n ? 'b' : 'a'), n ? b.v.b : b.v.a),
            grab: (e) => {
              const k = n ? 'b' : 'a',
                v0 = b.v[k],
                [go, end] = this.turn(
                  b.id,
                  (z, dy) => (z.v[k] = clamp(v0 - dy / 4, -40, 6)),
                  (z, m) => `${m} lane-${k} ${z.v[k].toFixed(1)}db`,
                )
              this.setState({ sel: b.id })
              this.hold(e, (dx, dy) => go(dy - dx), end)
            },
          })),
        }
      })
      const sendsV = d.sends.map((b, i) => ({ ...card(ix.find((y) => y.b.id === b.id)), gap: slot('s:' + i) }))
      const words = []
      const say = (q, sep) =>
        words.push({
          sep,
          name: BLOCKS[q.b.type].send ? q.b.v.style || q.name : q.b.type === 'drive' ? q.b.v.style : NAME[q.b.type],
          here: q.b.id === s.sel,
          bg: q.b.id === s.sel ? 'var(--ink)' : 'transparent',
          fg: q.b.id === s.sel ? 'var(--bg)' : q.b.on ? 'var(--ink)' : 'var(--dim)',
          strike: q.b.on ? 'none' : 'line-through',
          live: !!q.b.on,
          note: brief(q.b),
          pick: () => this.setState({ sel: q.b.id, band: 0 }),
          ...slot((q.lane || 'c') + ':' + q.i),
        })
      d.chain.forEach((b) => {
        const q = ix.find((y) => y.b.id === b.id)
        if (b.type !== 'split') return say(q, '|')
        b.lanes[1].forEach((y, j) =>
          say(
            ix.find((k) => k.b.id === y.id),
            j ? '|' : '| (dry +',
          ),
        )
        words.push({
          sep: ')',
          close: 1,
          name: '',
          note: '',
          strike: 'none',
          live: true,
          bg: 'transparent',
          fg: 'var(--ink)',
          pick: () => {},
          ...slot(`${b.id}.1:${b.lanes[1].length}`),
        })
      })
      d.sends.forEach((b) =>
        say(
          ix.find((y) => y.b.id === b.id),
          '>',
        ),
      )
      const ed = has('editor') ? this.editor(st, seen, ix, rec, cmp) : {},
        auto = d.sends.find((b) => b.type === 'verb'),
        key = auto && auto.id + '.send',
        lift = auto && (d.auto?.[key] || { verse: auto.v.send, chorus: auto.v.send })
      const patch = has('patch')
        ? [
            ['#', 'night-train', 'meek patch, ' + bpm.toFixed(0) + ' bpm'],
            ...ix
              .filter((q) => q.lane === 'c' || q.lane?.includes('.'))
              .map((q) => [
                '|',
                q.name + (q.b.tag ? ` "${q.b.tag}"` : ''),
                q.b.type === 'eq'
                  ? q.b.bands
                      .map(
                        (b) =>
                          `${TYPES[b.t]} ${fmtHz(b.f).replace(/ |Hz/g, '')}${/cut|notch/.test(b.t) ? '' : ' ' + sign(b.g)} q${b.q.toFixed(1)}`,
                      )
                      .join(', ') || 'flat'
                  : BLOCKS[q.b.type].params
                      .filter((p) => p.of || Math.abs(toU(p, q.b.v[p.k]) - toU(p, p.at)) > 0.01)
                      .map((p) => (p.of ? q.b.v[p.k] : `${p.label} ${this.text(q.b, p)}`))
                      .join(', '),
              ]),
            ...d.sends.map((b) => {
              const q = ix.find((y) => y.b.id === b.id)
              return [
                '>',
                q.name + (b.tag ? ` "${b.tag}"` : ''),
                BLOCKS[b.type].params
                  .filter((p) => p.of || p.fit || Math.abs(toU(p, b.v[p.k]) - toU(p, p.at)) > 0.01)
                  .map((p) => (p.of ? b.v[p.k] : `${p.label} ${this.text(b, p)}`))
                  .join(', '),
              ]
            }),
            ['=', 'fader', `${sign(d.out.v.level)} db`],
          ].map(([m, name, text]) => ({ m, name, text }))
        : []
      const src = !has('source')
        ? []
        : [
            ['#', `blocks/${NAME[x.b.type]}.toml`, ''],
            ['', 'name', `"${BLOCKS[x.b.type].name}"`],
            ['', 'shows', `"${BLOCKS[x.b.type].shows}"`],
            [
              '',
              'moves',
              `[${READ.filter((r) => FIX[r.k] === x.b.type)
                .map((r) => `"${r.label}"`)
                .join(', ')}]`,
            ],
            ['', '', '◆ meek may set it'],
            ...BLOCKS[x.b.type].params.map((p) => [
              p.fit ? '◆' : '◇',
              p.label,
              p.of ? p.of.join(', ') : `${show(p, p.a)} to ${show(p, p.b)}, from ${show(p, p.at)}`,
            ]),
            ...Object.entries(MAPS)
              .filter(([, m]) => m[x.b.type])
              .map(([k, m]) => ['', k, `"${m[x.b.type]}"`]),
          ].map(([m, name, text]) => ({ m, name, text }))
      const map = MAPS[s.daw],
        word = (p) => map.words[p.k] || p.label[0].toUpperCase() + p.label.slice(1),
        oct = (q) => ((2 * Math.asinh(1 / (2 * q))) / Math.LN2).toFixed(2)
      const asked = (b) =>
        b.type === 'eq'
          ? b.bands.map((q, i) => ({
              label: `Band ${i + 1}  ${TYPES[q.t]}`,
              value: `${fmtHz(q.f)}  ${/cut|notch/.test(q.t) ? '' : sign(q.g) + ' dB  '}${s.daw === 'REAPER' ? oct(q.q) + ' oct' : 'Q ' + q.q.toFixed(2)}`,
            }))
          : BLOCKS[b.type].params.map((p) => ({ label: word(p), value: p.of ? b.v[p.k] : show(p, b.v[p.k]) }))
      const daw = has('daw') ? asked(x.b) : []
      const plug = (q) => ({ name: q.name, plugin: map[q.b.type] || 'Two tracks', on: q.b.on, rows: asked(q.b) }),
        track = (name, of) => ({ name, plugs: ix.filter(of).map(plug) })
      const routes = Object.entries(ROUTES).map(([k, r]) => {
        const n = s.tried[k]
        return {
          name: k,
          about: r.about,
          line: r
            .chain()
            .map((b) => (b.type === 'split' ? '(dry + comp)' : b.type === 'drive' ? b.v.style : NAME[b.type]))
            .join(' | '),
          score: n == null ? '...' : Math.round(100 * n) + ' %',
          width: n == null ? '0%' : Math.round(100 * n) + '%',
          go: () => {
            this.route(k)
            this.say('route ' + k)
            setTimeout(() => this.match(), 160)
          },
        }
      })
      const hunks = has('review') ? this.suggest(ix) : []
      const HOUSE = [
          ['night-train', null],
          ['harbour', [1, 0, 2, 0, 1, 0, 0]],
          ['paper-moon', [0, 1, 0, 3, 0, 1, 0]],
          ['kite', [2, 0, 1, 0, 0, 2, 1]],
          ['low-tide', [0, 0, 3, 1, 0, 0, 0]],
          ['signal', [1, 2, 0, 0, 2, 0, 1]],
        ],
        cols = ['tone', 'esses', 'even', 'punch', 'tail', 'width', 'level']
      const last = s.log.filter((x) => x[1] !== 2).at(-1)
      const type = (p) => Object.fromEntries(Object.keys(PANES).map((k) => ['is' + k, k === p.type])),
        spare = () => Object.keys(PANES).find((k) => !has(k)) || 'takes'
      const view = (p, r, q, i) => ({
        id: p.id,
        flex: p.h + ' 1 0',
        ...type(p),
        type: p.type,
        title: PANES[p.type],
        kinds: Object.entries(PANES).map(([v, label]) => ({ v, label })),
        set: (e) => {
          const t = e.target.value
          this.setPane(p.id, (z) => {
            for (const r2 of z.rows)
              for (const c2 of r2.cols) for (const q2 of c2.panes) if (q2.type === t) q2.type = p.type
            z.p.type = t
          })
        },
        right: () =>
          this.setPane(p.id, (z) =>
            z.r.cols.splice(z.r.cols.indexOf(z.c) + 1, 0, { id: 'c' + ++pid, w: z.c.w / 1.6, panes: [pane(spare())] }),
          ),
        down: () => this.setPane(p.id, (z) => z.c.panes.splice(z.i + 1, 0, pane(spare(), p.h))),
        close: () =>
          this.setPane(p.id, (z) => {
            z.c.panes.splice(z.i, 1)
            if (!z.c.panes.length) z.r.cols.splice(z.r.cols.indexOf(z.c), 1)
          }),
        framed: !(s.layout === 'focus'),
        show: s.layout === 'focus' ? 'none' : 'flex',
        edge: s.layout === 'focus' ? 'transparent' : 'var(--line)',
        more: i < q.panes.length - 1,
        pull: (e) => {
          const el = e.currentTarget.parentElement,
            hAll = el.clientHeight,
            a = p.h,
            b = q.panes[i + 1].h,
            sumH = sum(q.panes.map((z) => z.h))
          this.hold(e, (dx, dy) =>
            this.setPane(p.id, (z) => {
              const m = clamp(a + (dy / hAll) * sumH, 0.15, a + b - 0.15)
              z.c.panes[z.i].h = m
              z.c.panes[z.i + 1].h = a + b - m
            }),
          )
        },
      })
      return {
        root: (el) => {
          if (el) this.root = el
        },
        keys: this.keys,
        prompt: (el) => {
          this.prompt = el
          if (el) this.aim()
        },
        bg: c.bg,
        low: c.low,
        line: c.line,
        dim: c.dim,
        ink: c.ink,
        you: c.you,
        orig: c.orig,
        bar: c.bar,
        onbar: c.onbar,
        font: bf.family,
        size: bf.size,
        weight: bf.weight,
        stretch: bf.width,
        tf: tf.family,
        ts: tf.size,
        tw: tf.weight,
        tx: tf.width,
        jf: FACES[look.text].jp ? bf.family : "'DotGothic16', monospace",
        js: FACES[look.text].jp ? '1em' : '16px',
        scan: look.scan,
        lines: ((k) =>
          `repeating-linear-gradient(0deg, rgba(0, 0, 0, ${0.2 * k}) 0 1px, transparent 1px 4px), radial-gradient(ellipse at center, transparent 70%, rgba(0, 0, 0, ${0.28 * k}))`)(
          luma(c.bg) > 0.2 ? 0.4 : 1,
        ),
        focus: s.layout === 'focus',
        framed: s.layout !== 'focus',
        pad: s.layout === 'focus' ? '0 7%' : '6px',
        song: 'night-train',
        bpm: bpm.toFixed(0),
        slower: () => this.tempo(Math.max(40, bpm - 1)),
        faster: () => this.tempo(Math.min(260, bpm + 1)),
        typeBpm: () => this.prefill('bpm ' + bpm.toFixed(0)),
        pct,
        wide: pct + '%',
        ...(pct >= 95
          ? { verdict: 'match', vjp: '一致' }
          : pct >= 75
            ? { verdict: 'close', vjp: '接近' }
            : { verdict: 'off', vjp: '不一致' }),
        tint: pct >= 95 ? 'var(--ink)' : 'var(--you)',
        parts: ['song', 'verse', 'chorus'].map((k) => this.tog(k, part === k, () => this.run('part ' + k))),
        cares: Object.keys(care).map((k) =>
          this.tog(k, !!care[k], () => {
            this.setState({ care: { ...care, [k]: care[k] ? 0 : 1 } })
            this.say(`${care[k] ? 'ignore' : 'match'} ${k}`)
            this.advise(20)
            setTimeout(() => this.rate(), 30)
          }),
        ),
        nears: Object.keys(NEAR).map((k) => this.tog(k, near === k, () => this.run('close ' + k))),
        ears: ['original', 'you', 'dry'].map((k) => this.tog(k, s.ear === k, () => this.run('hear ' + k))),
        play: this.play,
        playLabel: s.playing ? 'stop' : 'play',
        clock: `${Math.floor(s.at / 60)}:${(s.at % 60).toFixed(1).padStart(4, '0')}`,
        layouts: Object.keys(LAYOUTS).map((k, i) => this.tog(k, s.layout === k, () => this.run('layout ' + k))),
        matchAll: () => this.match(),
        matchLabel: s.busy ? 'stop' : 'match',
        undo: this.undo,
        redo: this.redo,
        rows: rows.map((r, n) => ({
          flex: r.h ? '0 0 ' + r.h : '1 1 0',
          cols: r.cols.map((q, m) => ({
            flex: q.w + ' 1 0',
            last: m === r.cols.length - 1,
            more: m < r.cols.length - 1,
            pull: (e) => {
              const w = e.currentTarget.parentElement.clientWidth,
                t = sum(r.cols.map((z) => z.w)),
                a = q.w,
                b = r.cols[m + 1].w
              this.hold(e, (dx) => {
                const now = copy(this.state.rows),
                  row_ = now.find((z) => z.id === r.id),
                  v = clamp(a + (dx / w) * t, 0.2, a + b - 0.2)
                row_.cols[m].w = v
                row_.cols[m + 1].w = a + b - v
                this.setState({ rows: now })
              })
            },
            panes: q.panes.map((p, i) => view(p, r, q, i)),
          })),
        })),
        source: src,
        chain,
        end: slot('c:' + d.chain.length),
        sends: sendsV,
        sendEnd: slot('s:' + d.sends.length),
        fader: card(ix.find((q) => q.b === d.out)),
        words,
        ed,
        readings: this.readings(cmp, ix),
        routes,
        hunks,
        agreed: has('review') && !!rec && !hunks.length,
        takeAll: () => this.match(),
        patch,
        copyPatch: async () => {
          try {
            await navigator.clipboard.writeText(patch.map((l) => `${l.m} ${l.name}  ${l.text}`).join('\n'))
            this.say('copied night-train.meek')
          } catch {
            this.say('this window may not copy: select the text instead', 1)
          }
        },
        daw,
        dawName: map[x.b.type] || 'Two tracks',
        daws: Object.keys(MAPS).map((k) => this.tog(k, s.daw === k, () => this.setState({ daw: k }))),
        selName: x.name,
        tracks: () => [
          track('vocal track', (q) => q.lane !== 's'),
          track('reverb track', (q) => q.b.type === 'verb'),
          track('delay track', (q) => q.b.type === 'echo'),
        ],
        songRef: has('song')
          ? this.cv('song', (z) =>
              paintSong(z, { st: s.ear === 'dry' ? play({ chain: [], sends: [], out: make('out') }) : st, ear: s.ear }),
            )
          : null,
        head: ((s.at / LENGTH) * 100).toFixed(2) + '%',
        sections: PARTS.map((p) => ({
          here: part === p.name,
          name: p.name,
          left: (p.a / LENGTH) * 100 + '%',
          width: ((p.b - p.a) / LENGTH) * 100 + '%',
          bg: part === p.name ? 'var(--ink)' : 'transparent',
          fg: part === p.name ? 'var(--bg)' : 'var(--dim)',
          pick: () => {
            this.setState({ at: p.a + 0.05 })
            if (p.name === 'verse' || p.name === 'chorus') this.run('part ' + (part === p.name ? 'song' : p.name))
          },
        })),
        seek: (e) => {
          const q = e.currentTarget.getBoundingClientRect(),
            go = (ev) => this.setState({ at: clamp(((ev.clientX - q.left) / q.width) * LENGTH, 0, LENGTH) })
          if (this.second(e)) return
          go(e)
          this.hold(e, (dx, dy, ev) => go(ev))
        },
        lifts: !auto
          ? []
          : PARTS.filter((p) => lift[p.name] != null).map((p) => ({
              left: (p.a / LENGTH) * 100 + '%',
              width: ((p.b - p.a) / LENGTH) * 100 + '%',
              top: ((clamp(lift[p.name], -40, 0) / -40) * 100).toFixed(1) + '%',
              color: d.auto?.[key] ? 'var(--you)' : 'var(--dim)',
              label: 'verb ' + sign(lift[p.name], 0) + ' dB',
              aria: `Reverb send in the ${p.name}`,
              grab: (e) => {
                const h = e.currentTarget.parentElement.clientHeight,
                  v0 = lift[p.name],
                  before = this.state.d
                this.hold(
                  e,
                  (dx, dy) => {
                    const n = copy(before)
                    n.auto = { ...n.auto, [key]: { ...lift, [p.name]: clamp(v0 - (dy / h) * 40, -40, 0) } }
                    this.setState({ d: n })
                  },
                  (moved, ev) => {
                    const now = this.state.d
                    if (ev.type === 'pointercancel') this.setState({ d: before })
                    else if (moved)
                      this.commit(now, `verb send ${now.auto[key][p.name].toFixed(0)}db in the ${p.name}`, before)
                  },
                )
              },
            })),
        hasLift: !!auto,
        takes: [...s.takes]
          .reverse()
          .map((t) => ({
            n: String(t.n).padStart(2, '0'),
            note: t.note,
            score: Math.round(100 * t.score) + ' %',
            go: () => this.back(t),
          })),
        takesRef: has('takes') ? this.cv('takes', (z) => paintTakes(z, s.takes)) : null,
        house: {
          cols: ['tone', 'ess', 'even', 'punch', 'verb', 'width', 'level'].map((label) => ({ label })),
          rows: HOUSE.map(([name, v]) => ({
            name,
            cells: cols.map((k, i) => {
              const n = v ? v[i] : Math.min(4, Math.round(cmp.rows.find((r) => r.k === k).n))
              return {
                fill: [
                  'transparent',
                  'conic-gradient(var(--you) 25%, transparent 0) 0 0 / 6px 6px',
                  'conic-gradient(var(--you) 25%, transparent 0 50%, var(--you) 0 75%, transparent 0) 0 0 / 6px 6px',
                  'conic-gradient(var(--you) 75%, transparent 0) 0 0 / 6px 6px',
                  'var(--you)',
                ][n],
              }
            }),
          })),
        },
        blocks: Object.keys(BLOCKS)
          .filter((k) => k !== 'out')
          .map((k, i) => {
            const b =
              (this.samples ||= {})[k] ||
              (this.samples[k] = {
                ...make(
                  k,
                  k === 'comp'
                    ? {}
                    : k === 'verb'
                      ? { send: -10 }
                      : k === 'echo'
                        ? { send: -8, feedback: 55 }
                        : k === 'drive'
                          ? { drive: 9 }
                          : {},
                  k === 'eq'
                    ? {
                        bands: [
                          band('lowcut', 90),
                          band('bell', 420, -5),
                          band('bell', 2400, 5, 1.2),
                          band('highshelf', 9000, 5, 0.7),
                        ],
                      }
                    : {},
                ),
                id: 'lib-' + k,
              })
            return {
              name: NAME[k],
              title: BLOCKS[k].name,
              jp: JP[k],
              about: BLOCKS[k].about,
              code: 'BLK-' + String(i + 1).padStart(2, '0'),
              count: k === 'eq' ? 'bands' : BLOCKS[k].params.length + ' knobs',
              ref: this.cv('st-lib-' + k, (z) =>
                paintStamp(
                  z,
                  b,
                  k === 'comp' || k === 'gate' ? { gr: WORDS.map((w) => Math.max(0, w.l + 22)) } : null,
                  bpm,
                ),
              ),
              add: () =>
                this.run(
                  'add ' +
                    NAME[k] +
                    (k === 'verb' || k === 'echo' || !x.lane || x.lane !== 'c' ? '' : ' after ' + x.name),
                ),
            }
          }),
        menu: s.menu,
        menuOpen: !!s.menu,
        menuX: (s.menu?.x || 0) + 'px',
        menuY: (s.menu?.y || 0) + 'px',
        closeMenu: () => this.setState({ menu: null }),
        choices: Object.keys(BLOCKS)
          .filter(
            (k) =>
              k !== 'out' &&
              (!s.menu?.slot?.startsWith('s') || BLOCKS[k].send) &&
              !(s.menu?.slot?.includes('.') && k === 'split'),
          )
          .map((k) => ({ name: NAME[k], jp: JP[k], about: BLOCKS[k].about, go: () => this.add(k, s.menu?.slot) })),
        looksOpen: s.looks,
        openLooks: () => this.setState({ looks: !s.looks, peek: null }),
        ownLook: () => {
          this.setState({ looks: false })
          this.run('layout look')
        },
        lookName: look.scheme,
        ...this.wardrobe(look, c, has),
        cmdOpen: cmd != null,
        cmdShut: cmd == null,
        cmd: cmd ?? '',
        openCmd: () => this.prefill(''),
        shutCmd: () => this.setState({ cmd: null }),
        typed: (e) => this.setState({ cmd: e.target.value, hint: null }),
        cmdKey: (e) => {
          const h = all[lit]
          if (e.key === 'Escape' || (e.key === 'Backspace' && !e.target.value)) {
            e.preventDefault()
            this.setState({ cmd: null })
            this.root?.focus?.()
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            this.setState({ hint: clamp(lit + (e.key === 'ArrowDown' ? 1 : -1), 0, Math.max(0, all.length - 1)) })
          } else if (e.key === 'Tab' && h) {
            e.preventDefault()
            this.prefill(h[0].replace(/<.*$/, ''))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const t = this.lists(e.target.value) && h ? h[0] : e.target.value
            this.setState({ cmd: null })
            this.run(t)
            this.root?.focus?.()
          }
        },
        hints: hints.map(([t, about], i) => ({
          t,
          about,
          on: first + i === lit,
          bg: first + i === lit ? 'var(--ink)' : 'transparent',
          fg: first + i === lit ? 'var(--bg)' : 'var(--ink)',
          soft: first + i === lit ? 'var(--bg)' : 'var(--dim)',
          go: () =>
            !this.lists(t) && /<|\d|[a-z]+ [a-z]+$/.test(t) && !/^(match|undo)$/.test(t)
              ? this.prefill(t.replace(/<.*$/, ''))
              : (this.setState({ cmd: null }), this.run(t)),
        })),
        hintsOpen: hints.length > 0,
        last: last[0],
        lastColor: last[1] ? 'var(--you)' : 'var(--ink)',
        log: s.log.map(([text, k]) => ({
          text,
          mark: ['>', '!', ''][k],
          color: ['var(--ink)', 'var(--you)', 'var(--dim)'][k],
          gap: k === 2 ? '0' : '8px',
        })),
        logRef: this.bottom,
        typing: s.typing || '',
        typeLine: (e) => this.setState({ typing: e.target.value, back: 0 }),
        send: (e) => {
          e.preventDefault()
          const q = (this.state.typing || '').trim()
          this.setState({ typing: '', back: 0 })
          if (q) this.run(q)
        },
        lineKey: (e) => {
          const old = s.log
            .filter((x) => x[1] === 0)
            .map((x) => x[0])
            .reverse()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const back = clamp((s.back || 0) + (e.key === 'ArrowUp' ? 1 : -1), 0, old.length)
            this.setState({ back, typing: back ? old[back - 1] : '' })
          } else if (e.key === 'Tab' && s.typing) {
            const h = this.hints(s.typing)[0]
            if (h) {
              e.preventDefault()
              this.setState({ typing: h[0].replace(/<.*$/, '') })
            }
          } else if (e.key === 'Escape') this.root?.focus?.()
        },
        still: (() => {
          const n = cmp.rows.filter((r) => !r.ok && care[r.group] && !(r.none && r.k !== 'echo')).length
          return n ? n + ' off' : 'none off'
        })(),
        roam: !has('chain') && !has('pipe'),
        pips: ix.map((q) => ({
          here: q.b.id === s.sel,
          on: !!q.b.on,
          name: q.name,
          lane: q.lane,
          pick: () => this.setState({ sel: q.b.id, band: 0 }),
          bg: q.b.id === s.sel ? 'var(--ink)' : q.b.on ? 'var(--bar)' : 'transparent',
          edge: q.b.id === s.sel ? 'var(--ink)' : 'var(--bar)',
        })),
        keysOn:
          cmd != null
            ? []
            : [
                ['m', s.busy ? 'stop' : 'match', () => this.match()],
                ['a', 'original / you', () => this.run('hear ' + (s.ear === 'original' ? 'you' : 'original'))],
                ['[ ]', 'block', () => this.keys({ key: ']', target: {}, preventDefault() {} })],
                ['b', 'bypass', () => this.flip(s.sel, 'on')],
                ['l', 'lock', () => this.flip(s.sel, 'lock')],
                ['u', 'undo', this.undo],
                ['p', 'chain as text', this.pipe],
                ['t', 'theme', () => this.prefill('theme ')],
                ['/', 'command', () => this.prefill('')],
              ].map(([k, label, go]) => ({ k, label, go })),
        flash: s.flash != null,
        flashText: s.flash + ' %',
      }
    }
  }

  return { Component, LAYOUTS, PANES, NAME, JP, HELP, MAPS, dial, index }
}
