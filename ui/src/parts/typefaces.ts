/** Size in pixels and weight. Pixel faces are set at whole multiples of their own grid, so no dot is blurred. */
type Cut = [size: number, weight: number]
type Face = { family: string; title?: Cut; text?: Cut; isCondensed?: true; hasJapanese?: true }

/** Every face, and what it is good for. Sizes are chosen so that they look equally big. Their files are in fonts.css. */
export const FACES = {
  silkscreen: { family: 'Silkscreen', title: [16, 400] },
  pressstart: { family: 'Press Start 2P', title: [12, 400] },
  workbench: { family: 'Workbench', title: [16, 400] },
  bigshoulders: { family: 'Big Shoulders', title: [19, 800] },
  saira: { family: 'Saira Extra Condensed', title: [20, 700] },
  dotgothic: { family: 'DotGothic16', title: [16, 400], text: [16, 400], hasJapanese: true },
  vt323: { family: 'VT323', title: [20, 400], text: [20, 400] },
  b612: { family: 'B612', title: [14, 700], text: [14, 400] },
  jersey: { family: 'Jersey 15', title: [20, 400], text: [19, 400] },
  geistpixel: { family: 'Geist Pixel', title: [16, 400], text: [15, 400] },
  geist: { family: 'Geist Mono', title: [13, 600], text: [13, 400] },
  kode: { family: 'Kode Mono', title: [14, 700], text: [13, 400] },
  martian: { family: 'Martian Mono', title: [12, 700], text: [11.5, 400], isCondensed: true },
  mplus: { family: 'M PLUS 1 Code', title: [15, 700], text: [15, 400], hasJapanese: true },
  jetbrains: { family: 'JetBrains Mono', title: [13, 700], text: [13, 400] },
} as const satisfies Record<string, Face>

type FaceName = keyof typeof FACES
export type Pair = { name: string; title: FaceName; text: FaceName; mood: string }

const pair = (name: string, title: FaceName, text: FaceName, mood: string): Pair => ({ name, title, text, mood })

/** A face for titles and one for everything else. The first is the one meek opens with. */
export const PAIRS: readonly [Pair, ...Pair[]] = [
  pair('pixel', 'silkscreen', 'dotgothic', 'chunky titles, dot-matrix text'),
  pair('terminal', 'vt323', 'vt323', 'an old terminal'),
  pair('cockpit', 'b612', 'b612', 'drawn for airliner screens'),
  pair('scanline', 'workbench', 'dotgothic', 'titles with gaps, like a tube'),
  pair('arcade', 'pressstart', 'vt323', '8-bit titles'),
  pair('poster', 'bigshoulders', 'dotgothic', 'tall, heavy titles'),
  pair('narrow', 'saira', 'mplus', 'condensed titles, clean text'),
  pair('score', 'jersey', 'jersey', 'heavy, like a scoreboard'),
  pair('modern', 'geistpixel', 'geist', 'thin pixel titles, plain text'),
  pair('square', 'kode', 'kode', 'square corners'),
  pair('sharp', 'martian', 'martian', 'small and sharp'),
  pair('code', 'jetbrains', 'jetbrains', 'what a code editor uses'),
]

export const pairOf = (name: string) => PAIRS.find((one) => one.name === name)

const familyOf = ({ family }: Face) => `'${family}', 'DotGothic16', monospace`

function cssOfFace(as: 'title' | 'text', face: Face): [string, string][] {
  const [size, weight] = face[as] ?? [16, 400]
  return [
    [`--${as}-font`, familyOf(face)],
    [`--${as}-size`, `${size}px`],
    [`--${as}-weight`, `${weight}`],
    [`--${as}-width`, face.isCondensed ? 'condensed' : 'normal'],
  ]
}

/** Japanese words come from the text face if it has them, else from DotGothic16. */
export function cssOfPair({ title, text }: Pair): Record<string, string> {
  const face: Face = FACES[text]
  const own = face.hasJapanese === true
  return Object.fromEntries([...cssOfFace('title', FACES[title]), ...cssOfFace('text', face), ['--jp-font', familyOf(own ? face : FACES.dotgothic)], ['--jp-size', own ? '1em' : '16px']])
}
