/* ---------- numbers ---------- */
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  lerp = (a, b, k) => a + (b - a) * k,
  sum = (a) => a.reduce((t, x) => t + x, 0),
  mean = (a) => (a.length ? sum(a) / a.length : 0)
const spread = (a) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
const dice = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const N = 72,
  LOW = 40,
  SPAN = 450,
  fOf = (x) => LOW * SPAN ** x,
  xOf = (f) => Math.log(f / LOW) / Math.log(SPAN),
  FREQ = Array.from({ length: N }, (_, i) => fOf(i / (N - 1)))
const NOTES = {
  '1/64': 1 / 16,
  '1/32': 1 / 8,
  '1/16T': 1 / 6,
  '1/16': 1 / 4,
  '1/8T': 1 / 3,
  '1/16D': 3 / 8,
  '1/8': 1 / 2,
  '1/4T': 2 / 3,
  '1/8D': 3 / 4,
  '1/4': 1,
  '1/4D': 1.5,
  '1/2': 2,
}
const noteMs = (note, bpm) => (NOTES[note] * 60000) / bpm

/* ---------- blocks: what each one has to turn. Adding a block means adding an entry here ---------- */
const db = (k, label, a, b, at, more) => ({ k, label, a, b, at, unit: 'dB', ...more }),
  hz = (k, label, a, b, at, more) => ({ k, label, a, b, at, unit: 'Hz', log: 1, ...more }),
  ms = (k, label, a, b, at, more) => ({ k, label, a, b, at, unit: 'ms', log: 1, ...more }),
  pc = (k, label, at, more) => ({ k, label, a: 0, b: 100, at, unit: '%', ...more }),
  kind = (k, label, of) => ({ k, label, of, at: of[0] })
const BLOCKS = {
  eq: { name: 'EQ', shows: 'tone', about: 'as many bands as you like', params: [db('out', 'output', -12, 12, 0)] },
  comp: {
    name: 'Compressor',
    shows: 'words',
    about: 'evens out words',
    params: [
      kind('style', 'style', ['vca', 'fet', 'opto', 'tube']),
      db('threshold', 'threshold', -48, 0, -14, { fit: 1 }),
      { k: 'ratio', label: 'ratio', a: 1, b: 20, at: 2, unit: ':1', log: 1, fit: 1 },
      ms('attack', 'attack', 0.1, 100, 10, { fit: 1 }),
      ms('release', 'release', 10, 1000, 100, { fit: 0.4 }),
      db('knee', 'knee', 0, 18, 6),
      db('makeup', 'make-up', -6, 18, 0),
      pc('mix', 'mix', 100),
      hz('key', 'key filter', 20, 500, 20),
    ],
  },
  deess: {
    name: 'De-esser',
    shows: 'tone',
    about: 'softens s and t',
    params: [
      hz('freq', 'frequency', 3000, 12000, 6800),
      db('threshold', 'threshold', -40, 0, -8, { fit: 1 }),
      db('range', 'range', 0, 18, 6, { fit: 0.5 }),
      ms('speed', 'speed', 0.5, 30, 3),
    ],
  },
  drive: {
    name: 'Saturator',
    shows: 'words',
    about: 'tape, tube, clip, amp',
    params: [
      kind('style', 'style', ['tape', 'tube', 'clip', 'amp']),
      db('drive', 'drive', 0, 24, 3, { fit: 1 }),
      db('tone', 'tone', -6, 6, 0),
      pc('mix', 'mix', 100, { fit: 0.4 }),
      db('out', 'output', -12, 6, 0),
    ],
  },
  gate: {
    name: 'Gate',
    shows: 'words',
    about: 'closes between words',
    params: [
      db('threshold', 'threshold', -70, -10, -50),
      db('range', 'range', 0, 60, 20),
      ms('hold', 'hold', 1, 500, 80),
      ms('release', 'release', 10, 1000, 150),
    ],
  },
  double: {
    name: 'Doubler',
    shows: 'time',
    about: 'copies either side',
    params: [
      { k: 'voices', label: 'voices', a: 1, b: 6, at: 2, unit: '', whole: 1 },
      { k: 'detune', label: 'detune', a: 0, b: 40, at: 9, unit: 'ct' },
      ms('delay', 'delay', 4, 60, 18),
      pc('width', 'width', 60, { fit: 1 }),
      db('level', 'level', -30, 0, -14, { fit: 0.5 }),
    ],
  },
  verb: {
    name: 'Reverb',
    shows: 'time',
    send: 1,
    about: 'plate, hall, room, spring',
    params: [
      kind('style', 'style', ['plate', 'hall', 'room', 'spring']),
      ms('pre', 'pre-delay', 1, 200, 10, { fit: 1, note: 1 }),
      { k: 'decay', label: 'decay', a: 0.2, b: 8, at: 1.2, unit: 's', log: 1, fit: 1 },
      pc('size', 'size', 60),
      hz('damp', 'damping', 1000, 18000, 9000),
      hz('low', 'low cut', 20, 800, 120),
      pc('width', 'width', 100, { fit: 0.4 }),
      db('duck', 'duck', 0, 12, 0),
      db('send', 'send', -40, 0, -28, { fit: 1 }),
    ],
  },
  echo: {
    name: 'Delay',
    shows: 'time',
    send: 1,
    about: 'repeats in time',
    params: [
      kind('style', 'style', ['tape', 'digital', 'ping-pong']),
      ms('time', 'time', 20, 1500, 375, { fit: 1, note: 1 }),
      pc('feedback', 'feedback', 20, { fit: 0.5 }),
      hz('low', 'low cut', 20, 1000, 200),
      hz('damp', 'high cut', 1000, 18000, 5000),
      pc('width', 'width', 50),
      db('duck', 'duck', 0, 12, 0),
      db('send', 'send', -40, 0, -36, { fit: 1 }),
    ],
  },
  split: {
    name: 'Split',
    shows: 'words',
    about: 'two lanes side by side',
    params: [db('a', 'lane a', -40, 6, 0), db('b', 'lane b', -40, 6, -12, { fit: 1 })],
  },
  out: {
    name: 'Fader',
    shows: 'words',
    about: 'level of the voice',
    params: [
      db('level', 'level', -24, 24, 0, { fit: 1 }),
      { k: 'pan', label: 'pan', a: -100, b: 100, at: 0, unit: '' },
    ],
  },
}
const TYPES = {
  bell: 'bell',
  lowshelf: 'low shelf',
  highshelf: 'high shelf',
  lowcut: 'low cut',
  highcut: 'high cut',
  notch: 'notch',
}
const paramOf = (type, k) => BLOCKS[type].params.find((p) => p.k === k)
const toU = (p, v) => (p.log ? Math.log(v / p.a) / Math.log(p.b / p.a) : (v - p.a) / (p.b - p.a))
const fromU = (p, u) => {
  const x = clamp(u, 0, 1),
    v = p.log ? p.a * (p.b / p.a) ** x : p.a + (p.b - p.a) * x
  return p.whole ? Math.round(v) : v
}
const BAND = {
  f: { a: 20, b: 20000, log: 1, unit: 'Hz' },
  g: { a: -18, b: 18, unit: 'dB' },
  q: { a: 0.1, b: 12, log: 1, unit: '' },
}
let serial = 0
const make = (type, v = {}, more = {}) => ({
  id: 'b' + ++serial,
  type,
  on: true,
  lock: false,
  tag: '',
  sync: {},
  v: Object.fromEntries(BLOCKS[type].params.map((p) => [p.k, v[p.k] ?? p.at])),
  ...(type === 'eq' ? { bands: [] } : {}),
  ...(type === 'split' ? { lanes: [[], []] } : {}),
  ...more,
})
const band = (t, f, g = 0, q = 1, on = true) => ({ t, f, g, q, on, dyn: false })
const copy = (x) => JSON.parse(JSON.stringify(x))

/* ---------- what an EQ band does ---------- */
const seen = new Map()
function curve(b) {
  const key = b.t + '|' + b.f.toFixed(1) + '|' + b.g.toFixed(2) + '|' + b.q.toFixed(3)
  let out = seen.get(key)
  if (out) return out
  const A = 10 ** (b.g / 40),
    w = (2 * Math.PI * Math.min(b.f, 20000)) / 48000,
    c = Math.cos(w),
    s = Math.sin(w),
    al = s / (2 * b.q),
    r = 2 * Math.sqrt(A) * al
  const [n, d] = {
    bell: [
      [1 + al * A, -2 * c, 1 - al * A],
      [1 + al / A, -2 * c, 1 - al / A],
    ],
    notch: [
      [1, -2 * c, 1],
      [1 + al, -2 * c, 1 - al],
    ],
    lowcut: [
      [(1 + c) / 2, -(1 + c), (1 + c) / 2],
      [1 + al, -2 * c, 1 - al],
    ],
    highcut: [
      [(1 - c) / 2, 1 - c, (1 - c) / 2],
      [1 + al, -2 * c, 1 - al],
    ],
    lowshelf: [
      [A * (A + 1 - (A - 1) * c + r), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - r)],
      [A + 1 + (A - 1) * c + r, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - r],
    ],
    highshelf: [
      [A * (A + 1 + (A - 1) * c + r), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - r)],
      [A + 1 - (A - 1) * c + r, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - r],
    ],
  }[b.t]
  const size = (k, p) => {
    const re = k[0] + k[1] * Math.cos(p) + k[2] * Math.cos(2 * p),
      im = k[1] * Math.sin(p) + k[2] * Math.sin(2 * p)
    return re * re + im * im
  }
  out = FREQ.map((f) => {
    const p = (2 * Math.PI * f) / 48000
    return clamp(10 * Math.log10(Math.max(1e-9, size(n, p) / size(d, p))), -48, 24)
  })
  if (seen.size > 6000) seen.clear()
  seen.set(key, out)
  return out
}
const eqCurve = (b) => {
  const out = FREQ.map(() => b.v.out)
  for (const x of b.bands)
    if (x.on) {
      const c = curve(x),
        k = x.dyn ? 0.55 : 1
      for (let i = 0; i < N; i++) out[i] += c[i] * k
    }
  return out
}

/* ---------- the song: a dry voice, word by word, and where the original's sits ---------- */
const PARTS = [
    ['intro', 0, 8],
    ['verse', 8, 24],
    ['chorus', 24, 40],
    ['break', 40, 48],
    ['chorus', 48, 64],
    ['outro', 64, 72],
  ].map(([name, a, b], i) => ({ name, a, b, i })),
  LENGTH = 72
const WORDS = (() => {
  const r = dice(77),
    out = []
  for (const p of PARTS)
    if (p.name === 'verse' || p.name === 'chorus')
      for (let line = 0; line < 4; line++)
        for (let i = 0, t = p.a + line * 4 + 0.1; i < 5; i++) {
          const d = 0.28 + 0.5 * r()
          out.push({
            t,
            d,
            part: p.i,
            name: p.name,
            l: -20 + (p.name === 'chorus' ? 1.5 : 0) + 15 * (r() - 0.5),
            p: 11 + 4 * (r() - 0.5),
            e: r() < 0.34 ? -5 + 5 * r() : -40,
          })
          t += d + 0.06 + 0.12 * r()
        }
  return out
})()
const hump = (f, at, wide) => Math.exp(-((Math.log2(f / at) / wide) ** 2))
const VOICE = FREQ.map(
  (f) =>
    -30 -
    2.6 * Math.abs(Math.log2(f / 480)) ** 1.35 +
    6 * hump(f, 520, 0.7) +
    5 * hump(f, 1350, 0.5) +
    5 * hump(f, 3000, 0.45) +
    4 * hump(f, 7600, 0.6) -
    (f < 150 ? 14 * Math.log2(150 / f) : 0) +
    1.1 * Math.sin(Math.log2(f) * 9) +
    0.8 * Math.sin(Math.log2(f) * 17 + 1),
)
const DRY = FREQ.map(
  (f, i) => VOICE[i] + 3.6 * hump(f, 290, 0.75) - 2.6 * hump(f, 3300, 0.6) - 4.6 / (1 + (7200 / f) ** 3),
)

const STYLE = { vca: [1, 1, 0], fet: [0.6, 0.6, 9], opto: [1.6, 1.6, 2], tube: [2, 1.3, 6] }
const over = (x, knee) => (knee > 0 && Math.abs(x) < knee / 2 ? (x + knee / 2) ** 2 / (2 * knee) : Math.max(0, x))
const blend = (parts) => 20 * Math.log10(sum(parts.map(([x, g]) => g * 10 ** (x / 20))) || 1e-6)
function pass(b, st, seenBy) {
  if (!b.on) return st
  const v = b.v,
    s = { ...st }
  if (b.type === 'eq') {
    const c = eqCurve(b),
      at = (f) => c[Math.round(xOf(f) * (N - 1))],
      body = (at(300) + at(700) + at(1500)) / 3
    s.S = st.S.map((x, i) => x + c[i])
    s.L = st.L.map((x) => x + body)
    s.E = st.E.map((x) => x + at(7000) - body)
  } else if (b.type === 'comp') {
    const [k, slow, warm] = STYLE[v.style],
      fast = 1 / (1 + (v.attack * slow) / 9),
      m = v.mix / 100,
      thin = 2.2 * toU(paramOf('comp', 'key'), v.key)
    let held = 0
    const gr = []
    s.L = st.L.map((x, i) => {
      const w = WORDS[i],
        gap = i ? Math.max(0, w.t - WORDS[i - 1].t - WORDS[i - 1].d) * 1000 : 1e4
      held = Math.max(over(x - thin - v.threshold, v.knee * k) * (1 - 1 / v.ratio), held * Math.exp(-gap / v.release))
      gr.push(held)
      return blend([
        [x - held + v.makeup, m],
        [x, 1 - m],
      ])
    })
    s.P = st.P.map((p, i) => p + gr[i] * (1 - fast) * m - gr[i] * fast * 0.22 * m)
    s.grit = st.grit + warm * m * Math.min(1, mean(gr) / 8)
    seenBy?.(b, { gr, into: st.L })
  } else if (b.type === 'deess') {
    const cut = st.E.map((x) => Math.min(v.range, Math.max(0, x - v.threshold) * 0.8))
    s.E = st.E.map((x, i) => x - cut[i])
    const lost = mean(cut.filter((x) => x > 0)) * 0.12
    s.S = st.S.map((x, i) => x - lost * hump(FREQ[i], v.freq, 0.6))
    seenBy?.(b, { cut, into: st.E })
  } else if (b.type === 'drive') {
    const m = v.mix / 100,
      hot = 1 - Math.exp(-v.drive / 9),
      lean = { tape: [1, -1.6], tube: [1.6, 0], clip: [0, 0.6], amp: [-9, -14] }[v.style]
    s.grit = st.grit + 100 * hot * m * { tape: 0.55, tube: 0.65, clip: 0.9, amp: 1 }[v.style]
    s.P = st.P.map((p) => p - hot * m * 3.4)
    s.S = st.S.map(
      (x, i) =>
        x +
        m * hot * (lean[0] * hump(FREQ[i], 160, 1.1) + lean[1] * hump(FREQ[i], 13000, 0.9)) +
        (v.tone * Math.log2(FREQ[i] / 1000)) / 6,
    )
    s.L = st.L.map((x) => x + v.out + hot * m * 1.2)
  } else if (b.type === 'gate') {
    const shut = st.L.map((x) => (x < v.threshold ? v.range : 0))
    s.L = st.L.map((x, i) => x - shut[i])
    seenBy?.(b, { gr: shut, into: st.L })
  } else if (b.type === 'double') {
    s.wide = st.wide + 0.9 * v.width * 10 ** (v.level / 26) * Math.min(1.5, 0.5 + v.voices / 4)
    s.copies = [...st.copies, v]
  } else if (b.type === 'split') {
    const lanes = b.lanes.map((lane) => lane.reduce((x, y) => pass(y, x, seenBy), st)),
      g = [v.a, v.b].map((x) => 10 ** (x / 20)),
      t = sum(g),
      at = (k) => (x, i) => sum(lanes.map((l, j) => (l[k][i] * g[j]) / t))
    s.L = st.L.map((_, i) => blend(lanes.map((l, j) => [l.L[i], g[j]])))
    for (const k of ['S', 'P', 'E']) s[k] = st[k].map(at(k))
    s.grit = sum(lanes.map((l, j) => (l.grit * g[j]) / t))
    s.wide = Math.max(...lanes.map((l) => l.wide))
  } else if (b.type === 'verb') {
    s.tails = [...st.tails, b]
    s.wide = st.wide + 0.55 * v.width * 10 ** (v.send / 24)
  } else if (b.type === 'echo') {
    s.taps = [...st.taps, b]
    s.wide = st.wide + 0.25 * v.width * 10 ** (v.send / 24)
  } else if (b.type === 'out') s.L = st.L.map((x) => x + v.level)
  return s
}
const start = () => ({
  S: DRY,
  L: WORDS.map((w) => w.l),
  P: WORDS.map((w) => w.p),
  E: WORDS.map((w) => w.e),
  grit: 0,
  wide: 2,
  tails: [],
  taps: [],
  copies: [],
})
const all = (d) => [...d.chain, ...d.sends, d.out]
const play = (d, seenBy) => all(d).reduce((st, b) => pass(b, st, seenBy), start())

/* ---------- readings: how the voice sits. `off` is how far one may be before you hear it ---------- */
const READ = [
  { k: 'tone', label: 'tone', group: 'tone', unit: 'dB', off: 0.9, tip: ['duller', 'brighter'] },
  { k: 'esses', label: 'esses', group: 'tone', unit: 'dB', off: 1 },
  { k: 'grit', label: 'grit', group: 'tone', unit: '%', off: 5 },
  { k: 'even', label: 'evenness', group: 'dynamics', unit: 'dB', off: 0.5 },
  { k: 'punch', label: 'punch', group: 'dynamics', unit: 'dB', off: 0.7 },
  { k: 'tail', label: 'reverb', group: 'space', unit: 'dB', off: 1 },
  { k: 'length', label: 'tail', group: 'space', unit: 's', off: 0.18 },
  { k: 'pre', label: 'pre-delay', group: 'space', unit: 'ms', off: 6 },
  { k: 'echo', label: 'echo', group: 'space', unit: 'dB', off: 1.6 },
  { k: 'every', label: 'every', group: 'space', unit: 'ms', off: 9 },
  { k: 'width', label: 'width', group: 'space', unit: '%', off: 5 },
  { k: 'level', label: 'level', group: 'level', unit: 'dB', off: 0.5 },
]
const centred = (S) => {
  let t = 0,
    n = 0
  for (let i = 0; i < N; i++)
    if (FREQ[i] > 180 && FREQ[i] < 9000) {
      t += S[i]
      n++
    }
  const m = t / n
  return S.map((x) => x - m)
}
function read(st, part, auto) {
  const here = WORDS.map((w, i) => i).filter((i) => part === 'song' || WORDS[i].name === part),
    of = (a) => here.map((i) => a[i]),
    loud = of(st.L),
    es = of(st.E).filter((x) => x > -25)
  const verb = st.tails[0],
    tap = st.taps[0],
    send = (b) => (auto && auto[b.id + '.send'] && part !== 'song' ? auto[b.id + '.send'][part] : b.v.send)
  const byPart = ['verse', 'chorus'].map((p) =>
    mean(WORDS.map((w, i) => (w.name === p ? st.L[i] : null)).filter((x) => x !== null)),
  )
  return {
    shape: centred(st.S),
    even:
      part === 'song'
        ? Math.sqrt(
            mean(
              ['verse', 'chorus'].map((p, j) =>
                mean(WORDS.map((w, i) => (w.name === p ? (st.L[i] - byPart[j]) ** 2 : null)).filter((x) => x !== null)),
              ),
            ),
          )
        : spread(loud),
    punch: mean(of(st.P)),
    esses: es.length ? mean(es) : -25,
    grit: Math.min(100, st.grit),
    tail: verb ? send(verb) : -40,
    length: verb ? verb.v.decay * (0.7 + 0.005 * verb.v.size) : 0,
    pre: verb ? verb.v.pre : 0,
    echo: tap ? send(tap) : -40,
    every: tap ? tap.v.time : 0,
    width: Math.min(100, st.wide),
    level: mean(loud),
  }
}
/* The original was made with a chain of its own, which nobody gets to see. Only its readings are known. */
const ORIGINAL = (() => {
  const d = {
    chain: [
      make(
        'eq',
        {},
        {
          bands: [
            band('lowcut', 95, 0, 0.7),
            band('bell', 300, -4.6, 0.9),
            band('bell', 3300, 3.2, 1),
            band('highshelf', 7600, 5.6, 0.7),
          ],
        },
      ),
      make('comp', { style: 'fet', threshold: -25, ratio: 4, attack: 2.4, release: 60 }),
      make('comp', { style: 'opto', threshold: -24, ratio: 2.4, attack: 24, release: 260 }),
      make('deess', { threshold: -4.5, range: 7 }),
      make('drive', { style: 'tape', drive: 4.2, mix: 70 }),
    ],
    sends: [
      make('verb', {
        style: 'plate',
        pre: noteMs('1/64', 128),
        decay: 1.9,
        damp: 6500,
        low: 220,
        width: 90,
        send: -13,
      }),
      make('echo', { time: noteMs('1/4', 128), feedback: 32, send: -21 }),
    ],
    out: make('out', { level: 9.5 }),
  }
  const st = play(d),
    at = { [d.sends[0].id + '.send']: { verse: -18, chorus: -11 } }
  return {
    st,
    d,
    song: read(st, 'song'),
    verse: read(st, 'verse', at),
    chorus: read(st, 'chorus', at),
    sends: { verse: -18, chorus: -11 },
  }
})()
const NEAR = { loose: 1.9, close: 1, exact: 0.5 }
function compare(mine, part, near) {
  const ref = ORIGINAL[part],
    far = mine.shape.map((x, i) => x - ref.shape[i]),
    heard = far.filter((_, i) => FREQ[i] > 90 && FREQ[i] < 15000)
  const out = READ.map((r) => {
    const yours = r.k === 'tone' ? Math.sqrt(mean(heard.map((x) => x * x))) : mine[r.k],
      theirs = r.k === 'tone' ? 0 : ref[r.k]
    const none = (r.k === 'every' && mine.echo <= -36) || ((r.k === 'length' || r.k === 'pre') && mine.tail <= -36),
      d = none ? null : yours - theirs,
      n = none ? 0 : Math.abs(d) / (r.off * NEAR[near])
    return { ...r, yours, theirs, d, none, n, ok: !none && n <= 1, close: none ? 0 : clamp(1 - (n - 0.6) / 8, 0, 1) }
  })
  return { rows: out, far }
}
const WEIGHT = {
  tone: 3,
  esses: 1,
  grit: 1,
  even: 2,
  punch: 1.5,
  tail: 1.5,
  length: 1,
  pre: 0.6,
  echo: 0.8,
  every: 0.5,
  width: 0.7,
  level: 1.5,
}
const total = (rows, care) => {
  const on = rows.filter((r) => care[r.group])
  return on.length ? sum(on.map((r) => r.close * WEIGHT[r.k])) / sum(on.map((r) => WEIGHT[r.k])) : 1
}

/* ---------- the recommendation: turn every unlocked control until your readings meet the original's ---------- */
const HOLD = {
  threshold: 0.4,
  ratio: 9,
  attack: 9,
  release: 14,
  mix: 5,
  send: 0.1,
  level: 0.05,
  range: 4,
  drive: 2,
  width: 3,
  b: 40,
}
function knobs(d, only) {
  const out = [],
    each = (b) => {
      b.lanes?.flat().forEach(each)
      if (b.lock || !b.on || (only && b.id !== only)) return
      for (const p of BLOCKS[b.type].params)
        if (p.fit)
          out.push({
            p,
            get: () => b.v[p.k],
            set: (x) => (b.v[p.k] = x),
            usual: toU(p, b.v[p.k]),
            keep: HOLD[p.k] ?? 0.4,
          })
    }
  all(d).forEach(each)
  return out
}
function cost(d, ks, part, care) {
  let t = 0
  const work = (b, m) => {
    if (b.type !== 'comp' || b.lock || !m.gr) return
    const x = mean(m.gr)
    t += 1.6 * (Math.max(0, 1.5 - x) ** 2 + Math.max(0, x - 5) ** 2)
  }
  const mine = read(play(d, work), part),
    fader = care.level && ks.find((k) => k.p === paramOf('out', 'level'))
  if (fader) {
    const was = fader.get()
    fader.set(clamp(was + ORIGINAL[part].level - mine.level, fader.p.a, fader.p.b))
    mine.level += fader.get() - was
  }
  for (const r of compare(mine, part, 'close').rows)
    t += (care[r.group] ? 1 : 0.03) * WEIGHT[r.k] * Math.min(120, r.none ? 60 : r.n * r.n)
  for (const k of ks) t += k.keep * (toU(k.p, k.get()) - k.usual) ** 2
  return t
}
function descend(d, ks, part, care, steps) {
  let best = cost(d, ks, part, care)
  for (const step of steps)
    for (let round = 0; round < 3; round++) {
      let moved = false
      for (const k of ks) {
        const was = k.get(),
          u = toU(k.p, was)
        let won = was
        for (const t of [u - step, u + step]) {
          k.set(fromU(k.p, t))
          const c = cost(d, ks, part, care)
          if (c < best - 1e-4) {
            best = c
            won = k.get()
            moved = true
          }
        }
        k.set(won)
      }
      if (!moved) break
    }
  cost(d, ks, part, care)
}
/** Gives an unlocked EQ bands where the voice is furthest from the original. Cuts go in the first EQ, lifts in the last. */
function fitTone(d, only, part) {
  const eqs = [],
    find = (b) => {
      b.lanes?.flat().forEach(find)
      if (b.type === 'eq' && b.on && !b.lock && (!only || b.id === only)) eqs.push(b)
    }
  d.chain.forEach(find)
  if (!eqs.length) return
  const rest = () => compare(read(play(d), part), part, 'close').far,
    miss = (far) => far.reduce((t, x, i) => t + (FREQ[i] > 70 && FREQ[i] < 15000 ? x * x : 0), 0)
  const tune = (x) => {
    const span = { f: [x.f / 1.5, x.f * 1.5], g: [-10, 10], q: [0.45, 1.8] }
    let best = miss(rest())
    for (const step of [0.3, 0.15, 0.07, 0.03])
      for (const k of ['g', 'f', 'q']) {
        if (k === 'g' && /cut|notch/.test(x.t)) continue
        for (const way of [-1, 1]) {
          const was = x[k]
          x[k] = clamp(k === 'g' ? was + way * step * 8 : was * 2 ** (way * step), ...span[k])
          const c = miss(rest())
          if (c < best) best = c
          else x[k] = was
        }
      }
  }
  for (const eq of eqs) for (const x of eq.bands) if (x.on && !/cut|notch/.test(x.t)) tune(x)
  for (let k = 0; k < 5; k++) {
    const far = rest()
    let best = null
    for (let i = 10; i < N - 4; i++) {
      const m = (far[i - 2] + far[i - 1] + far[i] + far[i + 1] + far[i + 2]) / 5
      if (!best || Math.abs(m) > Math.abs(best.m)) best = { i, m }
    }
    if (Math.abs(best.m) < 0.8) break
    const high = FREQ[best.i] > 6000,
      f = high ? 7500 : FREQ[best.i],
      eq = best.m > 0 && f < 1500 ? eqs[0] : eqs[eqs.length - 1],
      shelf = high && !eq.bands.some((x) => x.t === 'highshelf')
    if (eq.bands.length >= 8) break
    const x = { ...band(shelf ? 'highshelf' : 'bell', f, clamp(-best.m, -8, 8), shelf ? 0.7 : 0.9), fresh: true }
    eq.bands.push(x)
    tune(x)
  }
  for (const eq of eqs) {
    eq.bands = eq.bands.filter((x) => /cut|notch/.test(x.t) || Math.abs(x.g) > 0.4 || !x.fresh)
    for (const x of eq.bands) if (!/cut|notch/.test(x.t)) tune(x)
  }
}
function solve(
  from,
  { part = 'song', care = { tone: 1, dynamics: 1, space: 1, level: 1 }, only = null, bpm = 128 } = {},
) {
  const d = copy(from),
    ks = knobs(d, only)
  descend(d, ks, part, care, [0.22, 0.1, 0.05])
  if (care.tone) fitTone(d, only, part)
  descend(d, ks, part, care, [0.05, 0.025, 0.012, 0.006])
  if (care.tone) fitTone(d, only, part)
  descend(d, ks, part, care, [0.012, 0.006])
  for (const k of ks)
    if (k.keep >= 2 && Math.abs(toU(k.p, k.get()) - k.usual) < 0.04) k.set(fromU({ ...k.p, whole: 0 }, k.usual))
  const tidy = (b) => {
    b.lanes?.flat().forEach(tidy)
    for (const p of BLOCKS[b.type].params)
      if (p.note && b.sync[p.k]) {
        const near = Object.keys(NOTES).reduce((a, n) =>
          Math.abs(noteMs(n, bpm) - b.v[p.k]) < Math.abs(noteMs(a, bpm) - b.v[p.k]) ? n : a,
        )
        b.sync[p.k] = near
        b.v[p.k] = noteMs(near, bpm)
      }
  }
  all(d).forEach((b) => {
    if (!b.lock && (!only || b.id === only)) tidy(b)
  })
  return d
}
/* ---------- routes: four ways people build a vocal chain. meek fits each one to the same original ---------- */
const sends = () => [
  make('verb', {}, { sync: { pre: '1/64' }, tag: 'plate' }),
  make('echo', { style: 'tape' }, { sync: { time: '1/4' }, tag: 'quarter' }),
]
const cut = () => make('eq', {}, { tag: 'clean-up', bands: [band('lowcut', 90, 0, 0.71)] })
const ROUTES = {
  simple: { about: 'one of each', chain: () => [cut(), make('comp')] },
  serial: {
    about: 'two compressors in a row, two EQs',
    chain: () => [
      cut(),
      make('comp', { style: 'fet', attack: 3, release: 60, ratio: 4 }, { tag: 'peaks' }),
      make('comp', { style: 'opto', attack: 25, release: 250, ratio: 2 }, { tag: 'glue' }),
      make('deess'),
      make('eq', {}, { tag: 'air' }),
      make('drive', {}, { tag: 'tape' }),
    ],
  },
  parallel: {
    about: 'dry voice over a crushed copy',
    chain: () => [
      cut(),
      make(
        'split',
        { b: -8 },
        {
          tag: 'crush',
          lanes: [
            [make('comp', { ratio: 2, attack: 15 }, { tag: 'light' })],
            [
              make(
                'comp',
                { style: 'fet', threshold: -34, ratio: 12, attack: 1, release: 50, makeup: 8 },
                { tag: 'crush' },
              ),
            ],
          ],
        },
      ),
      make('deess'),
      make('eq', {}, { tag: 'air' }),
    ],
  },
  vintage: {
    about: 'tube into opto, tape first',
    chain: () => [
      make('drive', { style: 'tube' }, { tag: 'preamp' }),
      make('comp', { style: 'tube', attack: 30, release: 300 }, { tag: 'level' }),
      cut(),
      make('double', { level: -24, width: 30 }, { tag: 'spread' }),
    ],
  },
}
const build = (route, bpm = 128) => {
  const d = { chain: ROUTES[route].chain(), sends: sends(), out: make('out') }
  for (const b of d.sends) for (const k of Object.keys(b.sync)) b.v[k] = noteMs(b.sync[k], bpm)
  return d
}
