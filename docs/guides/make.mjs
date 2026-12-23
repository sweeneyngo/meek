// Builds the guides into a folder to host: the page, the parts of the style guide it wears, and what both guides show.
//   node docs/guides/make.mjs <folder>
// First run scripts/demo.sh and scripts/wasm.sh, for the song and for core in the browser. Needs ffmpeg.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCode } from './code.mjs'
import { readSong } from './song.mjs'

const PAGE = ['index.html', 'guides.css', 'num.js', 'kit.js', 'how.js', 'map.js', 'page.js']
const LOOK = ['style.css', 'look.js', 'paint.js']

const [, , folder] = process.argv
if (!folder) throw new Error('say which folder to build into')
const from = (path) => fileURLToPath(new URL(path, import.meta.url))
const guides = join(resolve(folder), 'guides')
const wears = join(resolve(folder), 'style-guide/prototype')
mkdirSync(guides, { recursive: true })
mkdirSync(wears, { recursive: true })
for (const file of PAGE) cpSync(from(file), join(guides, file))
for (const file of LOOK) cpSync(from(`../style-guide/prototype/${file}`), join(wears, file))

const { files, places, happens, change, wrong } = readCode()
if (wrong.length) throw new Error(`map.md and the code disagree:\n${wrong.join('\n')}`)
const code = {
  places,
  happens,
  change,
  files: Object.fromEntries(
    Object.entries(files).map(([path, { lines, uses, test }]) => [path, { lines, uses, test }]),
  ),
}
const song = await readSong(guides)
writeFileSync(join(guides, 'data.js'), `const CODE = ${JSON.stringify(code)}\nconst SONG = ${JSON.stringify(song)}\n`)

console.log(`${Object.keys(files).length} files on the map. What your vocal goes through:`)
const line = (name, readings) =>
  `${String(readings.filter(({ ok }) => ok).length).padStart(3)} of ${readings.length}  ${name}`
console.log(line('as it came', song.start))
for (const { unit, said, readings } of song.steps) console.log(line(`${unit} ${said}`, readings))
console.log(line(`a real render, within ${song.apart} dB of that`, song.measured))
