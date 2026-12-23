/* ---------- looks: colors, type, and how to tell whether they can be read ---------- */
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)),
  hexOf = (c) =>
    '#' +
    c
      .map((x) =>
        Math.round(clamp(x, 0, 255))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
      .toUpperCase()
const between = (a, b, k) => hexOf(rgbOf(a).map((v, i) => lerp(v, rgbOf(b)[i], k)))
const luma = (h) => {
  const [r, g, b] = rgbOf(h).map((x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const x = luma(a) + 0.05,
    y = luma(b) + 0.05
  return Math.max(x, y) / Math.min(x, y)
}
const toHsl = (h) => {
  const [r, g, b] = rgbOf(h).map((x) => x / 255),
    a = Math.max(r, g, b),
    z = Math.min(r, g, b),
    l = (a + z) / 2,
    d = a - z
  return {
    h: d ? 60 * (a === r ? ((g - b) / d + 6) % 6 : a === g ? (b - r) / d + 2 : (r - g) / d + 4) : 0,
    s: d ? d / (1 - Math.abs(2 * l - 1)) : 0,
    l,
  }
}
const fromHsl = ({ h, s, l }) => {
  const f = (n) => {
    const k = (n + h / 30) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return hexOf([f(0), f(8), f(4)].map((x) => x * 255))
}
/** Moves a color lighter or darker until it can be read on another. */
const readable = (x, on, need = 4.6) => {
  const c = toHsl(x),
    way = luma(on) < 0.18 ? 0.015 : -0.015
  for (let i = 0; i < 66 && contrast(fromHsl(c), on) < need; i++) c.l = clamp(c.l + way, 0, 1)
  return fromHsl(c)
}
/** How different two colors look, 0 to 1. Under 0.12 they are easy to mix up. */
const lab = (h) => {
  const [r, g, b] = rgbOf(h).map((x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)),
    l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b),
    m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b),
    s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
  return [
    0.2105 * l + 0.7936 * m - 0.0041 * s,
    1.978 * l - 2.4286 * m + 0.4506 * s,
    0.0259 * l + 0.7828 * m - 0.8087 * s,
  ]
}
const apart = (a, b) => {
  const x = lab(a),
    y = lab(b)
  return Math.hypot(...x.map((v, i) => v - y[i]))
}
/** A theme is five colors. The grays, the thin lines and the text on bars follow from them. */
function theme(bg, ink, you, orig, bar = you) {
  let k = 0.66,
    m = 0.45
  const low = between(bg, ink, 0.06)
  while (k < 1 && contrast(between(bg, ink, k), low) < 4.8) k += 0.02
  while (m > 0.2 && contrast(ink, between(bg, bar, m)) < 4.6) m -= 0.01
  return {
    bg,
    low,
    line: between(bg, bar, m),
    dim: between(bg, ink, k),
    ink,
    you,
    orig,
    bar,
    onbar: contrast(bg, bar) >= contrast(ink, bar) ? bg : ink,
  }
}
const THEMES = [
  [
    'signal',
    'warm black, hot red, cold blue',
    {
      bg: '#0E0C0C',
      low: '#1B1716',
      line: '#74260F',
      dim: '#A79F99',
      ink: '#F1ECE6',
      you: '#FF4A14',
      orig: '#38B6E8',
      bar: '#F0420D',
      onbar: '#0E0C0C',
    },
  ],
  ['darkroom', 'everything under a red lamp', theme('#140405', '#FF9C8C', '#FFF0DC', '#E8483A', '#E8483A')],
  ['sodium', 'a street lamp at night', theme('#100A02', '#FFE9BF', '#FFA51F', '#6E9DFF', '#F59A14')],
  ['rust', 'cream and oxide', theme('#1A0E09', '#F6E6CF', '#FF8A4C', '#84CDBC', '#D9692F')],
  ['amber', 'one amber tube', theme('#0B0703', '#FFB54A', '#FFF3DF', '#E0702A', '#C98832')],
  ['phosphor', 'one green tube', theme('#040D07', '#7CF5A2', '#FFC34A', '#62C6F0', '#55AB74')],
  ['ice', 'cold glass, yellow marks', theme('#060B0D', '#C9F0F5', '#FFD93B', '#58B4FF', '#82AAB1')],
  ['cobalt', 'blue frames, orange voice', theme('#060A1C', '#E4EAFF', '#FF7A45', '#8FBAFF', '#4C7BFF')],
  [
    'blue',
    'a blue screen',
    {
      bg: '#0A1966',
      low: '#10217A',
      line: '#4A5DBB',
      dim: '#AEB8F2',
      ink: '#F0F3FF',
      you: '#FFE24D',
      orig: '#7ACBFF',
      bar: '#AEB8F2',
      onbar: '#0A1966',
    },
  ],
  ['violet', 'pink voice, violet frames', theme('#0F0818', '#F0E6FF', '#FF6FA8', '#9DB0FF', '#B06BFF')],
  ['dusk', 'soft plum and coral', theme('#15111C', '#F5EAE6', '#FF8577', '#84C5E6', '#C58CD9')],
  ['acid', 'black and lime', theme('#0A0D04', '#F0F6DC', '#C8FF2E', '#A3A0FF', '#B4F01E')],
  [
    'cga',
    'four colors, 1981',
    {
      bg: '#000000',
      low: '#1C1C1C',
      line: '#AA00AA',
      dim: '#AAAAAA',
      ink: '#FFFFFF',
      you: '#FF55FF',
      orig: '#55FFFF',
      bar: '#FF55FF',
      onbar: '#000000',
    },
  ],
  ['bone', 'one ink, one red', theme('#0B0B0A', '#E9E4D4', '#FF5A3C', '#93B4C4', '#A6A294')],
  ['moss', 'field radio', theme('#0C100A', '#E6ECD8', '#F5C542', '#74B4CC', '#8DB356')],
  ['day', 'the first one, lights on', theme('#F1EDE4', '#171210', '#BE2705', '#0B4F80', '#BE2705')],
  [
    'paper',
    'a printed manual',
    {
      bg: '#E7E1D0',
      low: '#D9D2BE',
      line: '#8F8872',
      dim: '#595446',
      ink: '#15130E',
      you: '#A8230E',
      orig: '#164A6B',
      bar: '#15130E',
      onbar: '#E7E1D0',
    },
  ],
  ['lcd', 'a pocket calculator', theme('#B7C2A0', '#141A10', '#841C0C', '#142F60', '#2A3322')],
]
const SCHEMES = Object.fromEntries(THEMES.map(([k, , c]) => [k, c])),
  colorsOf = (look) => (look.scheme === 'mine' && look.mine) || SCHEMES[look.scheme] || SCHEMES.signal
/* Every face, with its size and weight as a title and as text. Sizes are chosen so they look equally big. */
const FACES = {
  silkscreen: { name: 'Silkscreen', title: [16, 400] },
  tiny5: { name: 'Tiny5', title: [16, 400] },
  pressstart: { name: 'Press Start 2P', title: [12, 400] },
  workbench: { name: 'Workbench', title: [16, 400] },
  bigshoulders: { name: 'Big Shoulders', title: [19, 800] },
  saira: { name: 'Saira Extra Condensed', title: [20, 700] },
  dotgothic: { name: 'DotGothic16', title: [16, 400], text: [16, 400], jp: 1 },
  vt323: { name: 'VT323', title: [20, 400], text: [20, 400] },
  b612: { name: 'B612', title: [14, 700], text: [14, 400] },
  handjet: { name: 'Handjet', title: [20, 700] },
  jersey: { name: 'Jersey 15', title: [20, 400], text: [19, 400] },
  geistpixel: { name: 'Geist Pixel', title: [16, 400], text: [15, 400] },
  geist: { name: 'Geist Mono', title: [13, 600], text: [13, 400] },
  kode: { name: 'Kode Mono', title: [14, 700], text: [13, 400] },
  martian: { name: 'Martian Mono', title: [12, 700], text: [11.5, 400], slim: 1 },
  mplus: { name: 'M PLUS 1 Code', title: [15, 700], text: [15, 400], jp: 1 },
  jetbrains: { name: 'JetBrains Mono', title: [13, 700], text: [13, 400] },
}
const PAIRS = {
  pixel: ['silkscreen', 'dotgothic', 'chunky titles, dot-matrix text'],
  terminal: ['vt323', 'vt323', 'an old terminal'],
  cockpit: ['b612', 'b612', 'drawn for airliner screens'],
  scanline: ['workbench', 'dotgothic', 'titles with gaps, like a tube'],
  arcade: ['pressstart', 'vt323', '8-bit titles'],
  poster: ['bigshoulders', 'dotgothic', 'tall, heavy titles'],
  narrow: ['saira', 'mplus', 'condensed titles, clean text'],
  score: ['jersey', 'jersey', 'heavy, like a scoreboard'],
  modern: ['geistpixel', 'geist', 'thin pixel titles, plain text'],
  square: ['kode', 'kode', 'square corners'],
  sharp: ['martian', 'martian', 'small and sharp'],
  code: ['jetbrains', 'jetbrains', 'what a code editor uses'],
}
const pairOf = (k) => ({ titles: PAIRS[k][0], text: PAIRS[k][1] }),
  pairName = (look) => Object.keys(PAIRS).find((k) => PAIRS[k][0] === look.titles && PAIRS[k][1] === look.text)
const stackOf = (k) => `'${FACES[k].name}', 'DotGothic16', monospace`,
  faceOf = (k, as) => {
    const f = FACES[k]
    return { family: stackOf(k), size: f[as][0] + 'px', weight: f[as][1], width: f.slim ? 'condensed' : 'normal' }
  }
