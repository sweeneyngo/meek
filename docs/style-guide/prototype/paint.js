/* ---------- pictures made of square dots ---------- */
const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
  22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
  53, 21,
]
const C4 = [12, 5, 6, 13, 4, 0, 1, 7, 11, 3, 2, 8, 15, 10, 9, 14]
const DITHERS = {
  bayer: (x, y) => (B8[(y & 7) * 8 + (x & 7)] + 0.5) / 64,
  dots: (x, y) => (C4[(y & 3) * 4 + (x & 3)] + 0.5) / 16,
  lines: (x, y) => ((y & 3) * 2 + (x & 1) + 0.5) / 8,
  noise: (x, y) => {
    const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
    return s - Math.floor(s)
  },
}
const abgr = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0
}

/** A small screen of square dots, drawn at its own size and shown enlarged. */
class Screen {
  constructor(el, look, cell = look.cell) {
    this.w = Math.max(1, Math.round(el.clientWidth / cell))
    this.h = Math.max(1, Math.round(el.clientHeight / cell))
    if (el.width !== this.w) el.width = this.w
    if (el.height !== this.h) el.height = this.h
    this.ctx = el.getContext('2d')
    this.img = this.ctx.createImageData(this.w, this.h)
    this.d = new Uint32Array(this.img.data.buffer)
    const c = colorsOf(look)
    this.c = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, abgr(v)]))
    this.t = DITHERS[look.dither]
  }
  dot(x, y, c) {
    x |= 0
    y |= 0
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = this.c[c]
  }
  tone(x, y, v, c) {
    if (v > this.t(x, y)) this.dot(x, y, c)
  }
  box(x, y, w, h, c, v = 1) {
    for (let j = Math.max(0, y | 0); j < Math.min(this.h, y + h); j++)
      for (let i = Math.max(0, x | 0); i < Math.min(this.w, x + w); i++) this.tone(i, j, v, c)
  }
  line(ys, c, thick = 1, dash = 0) {
    let was = null
    ys.forEach((y, x) => {
      if (y == null) {
        was = null
        return
      }
      y = Math.round(y)
      const a = was == null ? y : Math.min(was + (y > was ? 1 : 0), y),
        b = was == null ? y : Math.max(was - (y < was ? 1 : 0), y)
      was = y
      if (dash && x % (2 * dash) >= dash) return
      for (let j = a; j < b + thick; j++) this.dot(x, j, c)
    })
  }
  up(x, c, v = 1) {
    for (let y = 0; y < this.h; y++) this.tone(x, y, v, c)
  }
  dots(x, c, every = 3) {
    for (let y = 1; y < this.h; y += every) this.dot(x, y, c)
  }
  row(y, c, every = 3) {
    for (let x = 1; x < this.w; x += every) this.dot(x, y, c)
  }
  show() {
    this.ctx.putImageData(this.img, 0, 0)
  }
}
const along = (S, x) => {
  const p = clamp(x, 0, 1) * (N - 1),
    i = Math.min(N - 2, Math.floor(p))
  return lerp(S[i], S[i + 1], p - i)
}
const TOP = 16,
  DEEP = 50,
  toneY = (v, h) => ((TOP - v) / DEEP) * h,
  GAIN = 18,
  gainY = (g) => (GAIN - g) / (2 * GAIN)

/** The voice from low to high: yours filled, the original as a line, the EQ on top. */
function paintTone(s, { yours, orig, eq, want, mark }) {
  for (const f of [100, 1000, 10000]) s.dots(Math.round(xOf(f) * s.w), 'line', 3)
  for (const g of [-12, -6, 6, 12]) s.row(Math.round(gainY(g) * s.h), 'line', 6)
  s.row(Math.round(s.h / 2), 'line', 2)
  const at = (S) => Array.from({ length: s.w }, (_, x) => toneY(along(S, (x + 0.5) / s.w), s.h)),
    a = at(yours),
    b = at(orig)
  for (let x = 0; x < s.w; x++) {
    const top = a[x]
    for (let y = Math.max(0, Math.floor(top)); y < s.h; y++)
      s.tone(x, y, 0.62 - 0.52 * ((y - top) / (s.h - top + 1)), 'you')
    for (let y = Math.max(0, Math.floor(b[x])); y < Math.min(s.h, top); y++) s.tone(x, y, 0.24, 'orig')
  }
  s.line(a, 'you', 1)
  s.line(b, 'orig', 1)
  if (mark)
    for (let x = 0; x < s.w; x++) {
      const v = mark(fOf(x / s.w))
      if (v > 0.02) s.box(x, 0, 1, v * s.h * 0.4, 'ink', 0.35)
    }
  const bend = (c) => Array.from({ length: s.w }, (_, x) => gainY(along(c, (x + 0.5) / s.w)) * s.h)
  if (want) s.line(bend(want), 'orig', 1, 2)
  if (eq) s.line(bend(eq), 'ink', s.h > 60 ? 2 : 1)
}
/** Word by word: what went in, what came out, and what was taken off. On the right, in against out. */
function paintWords(s, { into, out, orig, gr, threshold, bend, list, now, floor = -44, scope = true }) {
  const q = Math.min(s.h, Math.round(s.w * 0.4)),
    wide = scope ? s.w - q - 6 : s.w,
    step = wide / list.length,
    y = (v) => clamp((v / floor) * s.h, 0, s.h)
  for (const v of [-12, -24, -36]) for (let x = 1; x < wide; x += 6) s.dot(x, Math.round(y(v)), 'line')
  list.forEach((i, k) => {
    const x = Math.round(k * step),
      w = Math.max(1, Math.round((k + 1) * step) - x - 1),
      a = y(into[i]),
      b = y(out[i])
    if (a < b) s.box(x, a, w, b - a, 'dim', 0.3)
    for (let j = Math.floor(b); j < s.h; j++)
      for (let z = x; z < x + w; z++)
        s.tone(z, j, i === now ? 1 : 0.75 - 0.5 * ((j - b) / (s.h - b + 1)), i === now ? 'ink' : 'you')
    s.box(x, b, w, 1, 'you')
    if (orig) s.box(x, y(orig[i]), w, 1, 'orig')
    if (gr) s.box(x, 0, w, Math.round((gr[i] / 24) * s.h * 0.5), 'ink')
  })
  if (threshold != null) for (let x = 0; x < wide; x++) if (x % 6 < 4) s.dot(x, Math.round(y(threshold)), 'ink')
  if (!scope) return
  const x0 = s.w - q,
    y0 = s.h - q,
    at = (v) => clamp((v - floor) / -floor, 0, 1) * q
  s.dots(x0 - 3, 'line', 2)
  for (let k = 0; k < q; k++) {
    if (k % 3 === 0) s.dot(x0 + k, s.h - k, 'line')
  }
  const c = Array.from({ length: q }, (_, k) => y0 + q - at(bend(floor + ((k + 0.5) / q) * -floor)))
  c.forEach((v, k) => {
    for (let j = Math.floor(v); j < s.h; j++) s.tone(x0 + k, j, 0.1, 'ink')
  })
  let was = null
  c.forEach((v, k) => {
    const n = Math.round(v)
    for (let j = Math.min(was ?? n, n); j <= Math.max(was ?? n, n); j++) {
      s.dot(x0 + k, j, 'ink')
      s.dot(x0 + k, j + 1, 'ink')
    }
    was = n
  })
  list.forEach((i) => {
    const x = Math.round(x0 + at(into[i])),
      z = Math.round(s.h - at(out[i]))
    s.box(x - 1, z - 1, 2, 2, 'you')
  })
}
/** One word, then what follows it: the gap before the reverb, its fade, the repeats, on the song's beat. */
const FADE = 2.4,
  tail = (b, t) =>
    t * 1000 < b.v.pre ? null : b.v.send - (60 * (t - b.v.pre / 1000)) / (b.v.decay * (0.7 + 0.005 * b.v.size))
function paintTime(s, { verbs, taps, copies, orig, bpm, solo }) {
  const beat = 60 / bpm,
    X = (t) => (t / FADE) * s.w,
    Y = (v) => clamp(v / -60, 0, 1) * s.h
  for (let t = 0, k = 0; t < FADE; t += beat / 4, k++) s.dots(Math.round(X(t)), 'line', k % 4 === 0 ? 2 : 6)
  for (const v of [-12, -24, -36, -48]) s.row(Math.round(Y(v)), 'line', 6)
  const word = X(0.085)
  s.box(0, 0, word, s.h, 'ink', 0.55)
  s.box(0, 0, word, 1, 'ink')
  for (let x = 0; x < s.w; x++) {
    const t = (x / s.w) * FADE - 0.085
    if (t < 0) continue
    for (const b of verbs) {
      const v = tail(b, t)
      if (v == null || v < -60) continue
      const top = Y(v)
      for (let y = Math.floor(top); y < s.h; y++)
        s.tone(
          x,
          y,
          (0.72 - 0.6 * (t / FADE)) * (1 - 0.55 * ((y - top) / (s.h - top + 1))),
          solo === 'echo' ? 'dim' : 'you',
        )
      s.dot(x, top, solo === 'echo' ? 'dim' : 'you')
    }
  }
  for (const b of taps)
    for (let k = 1; k < 24; k++) {
      const v = b.v.send + 20 * Math.log10(Math.max(0.001, b.v.feedback / 100)) * (k - 1),
        t = 0.085 + (k * b.v.time) / 1000 - 0.085
      if (t > FADE || v < -58) break
      const x = Math.round(X(t)),
        w = Math.max(3, Math.round(X(0.05)))
      s.box(x, Y(v), w, s.h, solo === 'verb' ? 'dim' : 'you', solo === 'verb' ? 0.4 : 0.85)
      s.box(x, Y(v), w, 1, solo === 'verb' ? 'dim' : 'you')
    }
  for (const c of copies || [])
    for (let k = 0; k < c.voices; k++) {
      const x = Math.round(X((c.delay * (0.6 + 0.35 * k)) / 1000)) + k
      s.box(x, Y(c.level), 2, s.h, 'you', 0.8)
    }
  if (orig) {
    const [v, e] = orig
    s.line(
      Array.from({ length: s.w }, (_, x) => {
        const t = (x / s.w) * FADE - 0.085,
          q = tail(v, t)
        return t < 0 || q == null || q < -60 ? null : Y(q)
      }),
      'orig',
      1,
    )
    if (e)
      for (let k = 1; k < 6; k++) {
        const q = e.v.send + 20 * Math.log10(e.v.feedback / 100) * (k - 1),
          t = (k * e.v.time) / 1000
        if (t > FADE || q < -58) break
        const x = Math.round(X(t)),
          w = Math.max(3, Math.round(X(0.05)))
        s.box(x, Y(q), w, 1, 'orig')
        s.box(x, Y(q), 1, 3, 'orig')
        s.box(x + w - 1, Y(q), 1, 3, 'orig')
      }
  }
}
/** The whole song: the original up, yours down. */
function paintSong(s, { st, ear }) {
  const mid = Math.round(s.h * 0.5),
    r = dice(5),
    grain = Array.from({ length: s.w }, () => 0.6 + 0.4 * r())
  let k = 0
  for (const p of PARTS) if (p.i) s.dots(Math.round((p.a / LENGTH) * s.w), 'line', 2)
  s.row(mid, 'line', 2)
  for (let x = 0; x < s.w; x++) {
    const t = (x / s.w) * LENGTH
    while (k < WORDS.length - 1 && t > WORDS[k].t + WORDS[k].d) k++
    const w = WORDS[k]
    if (t < w.t || t > w.t + w.d) continue
    const env = Math.min(1, (t - w.t) * 14, (w.t + w.d - t) * 9 + 0.3) * grain[x],
      a = clamp((ORIGINAL.st.L[k] + 34) / 26, 0.04, 1) * env * (mid - 2),
      b = st ? clamp((st.L[k] + 34) / 26, 0.04, 1) * env * (s.h - mid - 3) : 0
    for (let y = 0; y < a; y++) s.tone(x, mid - 1 - y, (1.05 - 0.8 * (y / a)) * (ear === 'original' ? 1 : 0.55), 'orig')
    for (let y = 0; y < b; y++) s.tone(x, mid + 1 + y, (1.05 - 0.8 * (y / b)) * (ear === 'original' ? 0.4 : 1), 'you')
  }
}
const shape = (b) => {
  const v = b.v,
    k = { tape: 1.4, tube: 1.9, clip: 4, amp: 6 }[v.style] * (0.4 + v.drive / 8)
  return (x) =>
    v.style === 'clip'
      ? clamp(x * (1 + v.drive / 8), -1, 1)
      : v.style === 'tube'
        ? x > 0
          ? Math.tanh(x * k) / Math.tanh(k)
          : (Math.tanh(x * k * 0.6) / Math.tanh(k * 0.6)) * 0.9
        : Math.tanh(x * k) / Math.tanh(k)
}
/** What a block is doing, at the size of a stamp. */
function paintStamp(s, b, made, bpm) {
  const fill = (y, c = 'ink', v = 0.35) => {
      for (let x = 0; x < s.w; x++) {
        const top = y((x + 0.5) / s.w) * s.h
        for (let j = Math.floor(top); j < s.h; j++) s.tone(x, j, v, c)
      }
    },
    line = (y, c = 'ink') =>
      s.line(
        Array.from({ length: s.w }, (_, x) => y((x + 0.5) / s.w) * (s.h - 1)),
        c,
      ),
    on = b.on ? 'ink' : 'line'
  if (b.type === 'eq') {
    const c = eqCurve(b),
      y = (x) => clamp((12 - along(c, x)) / 24, 0, 1)
    s.row(s.h >> 1, 'line', 2)
    for (let x = 0; x < s.w; x++) {
      const m = s.h / 2,
        t = y(x / s.w) * s.h
      for (let j = Math.min(m, t) | 0; j < Math.max(m, t); j++) s.tone(x, j, 0.35, on)
    }
    line(y, on)
  } else if (b.type === 'comp' || b.type === 'gate') {
    const gr = made?.gr || [],
      n = Math.min(gr.length, s.w >> 1)
    for (let k = 0; k < n; k++) s.box(k * 2, 0, 1, clamp(gr[Math.floor((k / n) * gr.length)] / 14, 0, 1) * s.h, on)
  } else if (b.type === 'deess') {
    const y = (x) => 0.18 + (b.v.range / 18) * 0.8 * hump(fOf(x * 0.55 + 0.45), b.v.freq, 0.45)
    for (let x = 0; x < s.w; x++) for (let j = Math.floor(0.18 * s.h); j < y(x / s.w) * s.h; j++) s.tone(x, j, 0.45, on)
    line(y, on)
  } else if (b.type === 'drive') {
    const f = shape(b),
      w = Math.min(s.w, s.h * 2),
      x0 = (s.w - w) >> 1,
      ys = Array.from({ length: s.w }, (_, x) =>
        x < x0 || x >= x0 + w ? null : ((1 - f(((x - x0) / w) * 2 - 1)) / 2) * (s.h - 1),
      )
    s.row(s.h >> 1, 'line', 2)
    ys.forEach((y, x) => {
      if (y != null) for (let j = Math.min(y, s.h / 2) | 0; j < Math.max(y, s.h / 2); j++) s.tone(x, j, 0.35, on)
    })
    s.line(ys, on)
  } else if (b.type === 'verb') {
    const y = (x) => {
      const v = tail(b, x * 2)
      return v == null ? 1 : clamp((v + 6) / -46, 0, 1)
    }
    for (let x = 0; x < s.w; x++)
      for (let j = Math.floor(y(x / s.w) * s.h); j < s.h; j++) s.tone(x, j, 0.8 - 0.75 * (x / s.w), on)
  } else if (b.type === 'echo') {
    for (let k = 0; k < 7; k++) {
      const v = k ? b.v.send + 20 * Math.log10(Math.max(0.001, b.v.feedback / 100)) * (k - 1) : 0,
        x = ((k * b.v.time) / 1000 / 2) * s.w
      if (x > s.w || v < -48) break
      s.box(x, clamp(v / -52, 0, 1) * s.h, 3, s.h, on, k ? 0.6 : 1)
    }
  } else if (b.type === 'double') {
    const m = s.w / 2,
      r = dice(9)
    s.box(m - 1, 2, 2, s.h, on)
    for (let k = 0; k < b.v.voices * 2; k++) {
      const side = k % 2 ? 1 : -1,
        x = m + side * (0.12 + 0.3 * (b.v.width / 100) * (0.6 + 0.4 * r())) * s.w
      s.box(x, s.h * (0.25 + 0.5 * r()), 2, s.h, on, 0.6)
    }
  } else if (b.type === 'split') {
    const m = s.h / 2,
      x0 = s.w * 0.22,
      x1 = s.w * 0.78,
      w = clamp((b.v.b + 40) / 46, 0.1, 1)
    for (let x = 0; x < s.w; x++) {
      if (x < x0 - m * 0.6 || x > x1 + m * 0.6) {
        s.dot(x, m, on)
        continue
      }
      const k = x < x0 ? (x - x0 + m * 0.6) / (m * 0.6) : x > x1 ? (x1 + m * 0.6 - x) / (m * 0.6) : 1
      s.dot(x, m - k * m * 0.6, on)
      s.dot(x, m + k * m * 0.6, on)
    }
    s.box(x0, m * 0.4 - 3, x1 - x0, 7, on, 0.5)
    s.box(x0, m * 1.6 - 3, (x1 - x0) * w, 7, on, 0.5)
  } else if (b.type === 'out') {
    const w = clamp((b.v.level + 24) / 48, 0, 1) * s.w
    s.box(0, s.h * 0.3, w, s.h * 0.4, on, 0.6)
    s.box(w - 1, 0, 2, s.h, on)
    s.dots(s.w >> 1, 'line', 2)
  }
}
function paintTakes(s, list) {
  const x = (i) => 2 + (i / Math.max(1, list.length - 1)) * (s.w - 5),
    y = (v) => (1 - clamp((v - 0.3) / 0.7, 0, 1)) * (s.h - 4) + 1
  for (const v of [0.5, 0.75, 1]) s.row(Math.round(y(v)), 'line', 3)
  const at = (q) => {
    const p = ((q - 2) / (s.w - 5)) * (list.length - 1),
      i = clamp(Math.floor(p), 0, Math.max(0, list.length - 2))
    return list.length < 2 ? y(list[0].score) : lerp(y(list[i].score), y(list[i + 1].score), clamp(p - i, 0, 1))
  }
  for (let q = 2; q < s.w - 3; q++) for (let j = Math.floor(at(q)); j < s.h; j++) s.tone(q, j, 0.3, 'you')
  s.line(
    Array.from({ length: s.w }, (_, q) => (q < 2 || q >= s.w - 3 ? null : at(q))),
    'you',
  )
  list.forEach((t, i) => s.box(x(i) - 1, y(t.score) - 1, 3, 3, i === list.length - 1 ? 'ink' : 'you'))
}
/** A board of small lamps to pick a color from: hue across and light to dark downwards, or one row from gray to strong. */
function paintLamps(el, pick, cols, rows) {
  const w = cols * 4,
    h = rows * 4
  if (el.width !== w) el.width = w
  if (el.height !== h) el.height = h
  const ctx = el.getContext('2d'),
    img = ctx.createImageData(w, h),
    d = new Uint32Array(img.data.buffer)
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const c = abgr(
        fromHsl(
          rows > 1
            ? { h: ((i + 0.5) / cols) * 360, s: pick.s, l: 1 - (j + 0.5) / rows }
            : { h: pick.h, s: (i + 0.5) / cols, l: clamp(pick.l, 0.3, 0.7) },
        ),
      )
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) d[(j * 4 + y) * w + i * 4 + x] = c
    }
  ctx.putImageData(img, 0, 0)
}
