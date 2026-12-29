// Can every text be read in every theme, can your voice be told from the original's,
// and do tokens.json and themes.txt give the same colors as look.js?
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const { THEMES, contrast, apart } = new Function(
  read('model.js') + '\n' + read('look.js') + '\nreturn { THEMES, contrast, apart }',
)()
const tokens = JSON.parse(read('../tokens.json')).color.tokens
const table = read('../../../tests/contracts/themes.txt').split('\n')
const NAMES = { orig: 'original', onbar: 'on-bar' }

/** text, what it sits on, and the least contrast it needs */
const PAIRS = [
  ['ink', 'bg', 7],
  ['dim', 'bg', 4.5],
  ['you', 'bg', 4.5],
  ['orig', 'bg', 4.5],
  ['ink', 'low', 4.5],
  ['dim', 'low', 4.5],
  ['you', 'low', 4.5],
  ['orig', 'low', 4.5],
  ['bg', 'you', 4.5],
  ['bg', 'ink', 4.5],
  ['bg', 'dim', 4.5],
  ['ink', 'line', 4.5],
  ['onbar', 'bar', 4.5],
  ['bar', 'bg', 3],
  ['line', 'bg', 1.5],
]
let wrong = 0
for (const [name, , c] of THEMES) {
  const found = PAIRS.filter(([a, b, need]) => contrast(c[a], c[b]) < need).map(
    ([a, b, need]) => `${a} on ${b} is ${contrast(c[a], c[b]).toFixed(1)}, needs ${need}`,
  )
  for (const [a, b] of [
    ['you', 'orig'],
    ['you', 'ink'],
    ['orig', 'ink'],
  ])
    if (apart(c[a], c[b]) < 0.12) found.push(`${a} and ${b} look alike`)
  if (contrast(c.you, c.orig) < 1.2) found.push('you and original are equally light')
  for (const [k, hex] of Object.entries(c))
    if (tokens.find((t) => t.name === (NAMES[k] ?? k)).value[name] !== hex.toLowerCase())
      found.push(`tokens.json has another ${k}`)
  const row = table.find((line) => line.startsWith(`| \`${name}\` |`)) ?? ''
  if (!['bg', 'ink', 'you', 'orig', 'bar'].every((k) => row.includes(c[k].toLowerCase())))
    found.push('themes.txt has other colors')
  wrong += found.length
  console.log(name.padEnd(9), found.join('; ') || 'ok')
}
process.exit(wrong ? 1 : 0)
