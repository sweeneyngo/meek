// Makes the files of meek's logo from the dots typed in star.txt and word.txt.
//   node docs/logo/make.mjs          writes them
//   node docs/logo/make.mjs --check  says which of them are out of date
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const at = (path) => new URL(path, import.meta.url)
const read = (path) => readFileSync(at(path), 'utf8')
const rowsOf = (dots) => dots.split('\n')
const [YOU, ORIGINAL, RED, BLACK] = ['#ff4a14', '#38b6e8', '#f0420d', '#0e0c0c']

/** How much of a corner is worn off, in dots. */
const WORN = 0.75

/** Every dot as a square. */
const square = (rows) =>
  rows
    .flatMap((row, y) => [...row.matchAll(/#+/g)].map(({ index, 0: { length } }) => `M${index} ${y}h${length}v1h-${length}z`))
    .join('')

/** Right, down, left, up. */
const WAYS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
/** The sides of the dots that have nothing beside them, one after the other and clockwise, for each group of dots. */
function loopsOf(rows) {
  const isOff = (x, y) => rows[y]?.[x] !== '#'
  const sidesOf = (x, y) => [
    isOff(x, y - 1) && { x, y, way: 0 },
    isOff(x + 1, y) && { x: x + 1, y, way: 1 },
    isOff(x, y + 1) && { x: x + 1, y: y + 1, way: 2 },
    isOff(x - 1, y) && { x, y: y + 1, way: 3 },
  ]
  const sides = rows.flatMap((row, y) => [...row].flatMap((_, x) => (isOff(x, y) ? [] : sidesOf(x, y).filter(Boolean))))
  const left = new Set(sides)
  const loops = []
  for (const first of sides) {
    if (!left.has(first)) continue
    const loop = []
    let side = first
    do {
      loop.push(side)
      left.delete(side)
      const [x, y] = [side.x + WAYS[side.way][0], side.y + WAYS[side.way][1]]
      const from = sides.filter((one) => one.x === x && one.y === y)
      // Where two dots only touch at a corner, stay with this one.
      side = from.find(({ way }) => way === (side.way + 1) % 4) ?? from[0]
    } while (side !== first)
    loops.push(loop)
  }
  return loops
}

/** The dots with their corners worn round. A side shorter than two dots is all curve, so steps turn into waves. */
function worn(rows) {
  const lineOf = (loop) => {
    const corners = loop.filter(({ way }, i) => way !== loop.at(i - 1).way)
    const far = (one, other) => Math.abs(one.x - other.x) + Math.abs(one.y - other.y)
    return corners.map((corner, i) => {
      const [before, after] = [corners.at(i - 1), corners[(i + 1) % corners.length]]
      const [from, to] = [before, after].map((other) => Math.min(far(corner, other) / 2, WORN))
      const [[a, b], [c, d]] = [WAYS[before.way], WAYS[corner.way]]
      return `${corner.x - a * from} ${corner.y - b * from}Q${corner.x} ${corner.y} ${corner.x + c * to} ${corner.y + d * to}`
    })
  }
  return loopsOf(rows)
    .map((loop) => `M${lineOf(loop).join('L')}Z`)
    .join('')
}

/* ---------- the drawings ---------- */
/** Your half of the star, on 40 dots and on 16. The original's is the same half, turned around. */
const [large, small] = read('star.txt').trimEnd().split('\n\n').map(rowsOf)
const word = rowsOf(read('word.txt').trimEnd())
const SMALL = square(small)

const svg = (w, h, inner, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${more}>${inner}</svg>\n`
/** On a colored ground everything is black, and yours is woven from dots a quarter the size. */
const WOVEN = `<defs><pattern id="woven" width=".5" height=".5" patternUnits="userSpaceOnUse"><path fill="${BLACK}" d="M0 0h.25v.25H0zM.25 .25h.25v.25h-.25z"/></pattern></defs>`
const starOn = (x, y, k) =>
  `<g transform="translate(${x} ${y}) scale(${k}) translate(-1 -4)"><path fill="url(#woven)" shape-rendering="crispEdges" d="${square(large)}"/><path fill="${BLACK}" transform="rotate(180 20 20)" d="${worn(large)}"/></g>`
const wordOn = (x, y, k) => `<path fill="${BLACK}" transform="translate(${x} ${y}) scale(${k})" d="${worn(word)}"/>`
const poster = (w, h, inner) => svg(w, h, `${WOVEN}<path fill="${RED}" d="M0 0h${w}v${h}H0z"/>${inner}`)

const FILES = {
  'star.svg': svg(40, 40, `<path fill="${YOU}" d="${worn(large)}"/><path fill="${ORIGINAL}" transform="rotate(180 20 20)" d="${worn(large)}"/>`),
  // The guides take the half out of this one, to give it the colors of their theme.
  'icon.svg': svg(
    16,
    16,
    `<defs><path id="half" d="${SMALL}"/></defs><use href="#half" fill="${YOU}"/><use href="#half" fill="${ORIGINAL}" transform="rotate(180 8 8)"/>`,
    ' shape-rendering="crispEdges"',
  ),
  'banner.svg': poster(740, 240, starOn(32, 24, 6) + wordOn(300, 65, 11)),
  'link.svg': poster(1200, 630, starOn(52, 48, 16) + wordOn(704, 462, 12)),
}
/** The star as `meek` types it, two dots in a character: nothing, the upper one, the lower one, both. Yours is light. */
function typed(rows) {
  const n = rows.length
  const isYours = (x, y) => rows[y][x] === '#'
  const isOriginals = (x, y) => isYours(n - 1 - x, n - 1 - y)
  const markOf = (isOn, marks, x, y) => marks[Number(isOn(x, y)) + 2 * Number(isOn(x, y + 1))]
  const lines = Array.from({ length: n / 2 }, (_, line) =>
    Array.from({ length: n }, (_, x) => {
      const yours = markOf(isYours, ` '.:`, x, 2 * line)
      return yours === ' ' ? markOf(isOriginals, ` ",#`, x, 2 * line) : yours
    }),
  )
  // The first column is empty, and `meek` leaves it out.
  return lines.map((line) => line.slice(1).join('').trimEnd()).join('\n').replace(/^\n+|\n+$/g, '')
}

/** Where the star is written down once more. The prototype opens without a server, so it can't read a file. */
const starIn = (path) => read(path).split('\n\n')[0].split('\n').map((line) => line.slice(0, 40).trimEnd()).join('\n')
const COPIES = [
  ['../style-guide/prototype/parts.js', SMALL, read('../style-guide/prototype/parts.js')],
  ['README.md', typed(large), read('README.md')],
  ['../../crates/cli/tests/logo.txt', typed(large), starIn('../../crates/cli/tests/logo.txt')],
]

const isCheck = process.argv.includes('--check')
const stale = Object.entries(FILES).filter(([name, made]) => !existsSync(at(name)) || read(name) !== made)
if (!isCheck) for (const [name, made] of stale) writeFileSync(at(name), made)
const wrong = [
  ...(isCheck ? stale.map(([name]) => `docs/logo/${name} is out of date: run node docs/logo/make.mjs`) : []),
  ...COPIES.filter(([, star, text]) => !text.includes(star)).map(([path, star]) => `${path} has another star. It should be:\n${star}`),
  ...(large.some((row) => /^#|#$/.test(row)) ? ['star.txt: keep the first and the last column of the large half empty'] : []),
]
console.log(wrong.length ? wrong.join('\n') : `the logo's ${Object.keys(FILES).length} files are ${isCheck || stale.length === 0 ? 'up to date' : 'written'}`)
process.exit(wrong.length ? 1 : 0)
