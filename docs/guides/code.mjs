// Reads meek's source and the words about it in map.md, and says where the two no longer agree.
//   node docs/guides/code.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(ROOT + path, 'utf8')

/** Core's list of its own files says nothing about how meek works. */
const LEFT_OUT = ['crates/core/src/lib.rs']
/** Uses that no import shows: the page asks the server over HTTP, and core through WebAssembly. */
const DOORS = [
  ['ui/src/api.ts', 'crates/cli/src/serve.rs'],
  ['ui/src/rig.ts', 'crates/web/src/lib.rs'],
]
/** The places in map.md, in order, by the names its chart gives them. */
const CHART = ['see', 'knows', 'cli', 'web', 'core']

/* ---------- the code ---------- */
const isSource = (path) => /\.(rs|ts|js|vue)$/.test(path) && !/\.test\.|fixtures|fake-|\.d\.ts$/.test(path)

function sources() {
  const crates = readdirSync(`${ROOT}crates`).map((crate) => `crates/${crate}/src`)
  const inside = (folder) => readdirSync(ROOT + folder, { recursive: true }).map((name) => posix.join(folder, name))
  return [...crates, 'ui/src'].flatMap(inside).filter((path) => isSource(path) && !LEFT_OUT.includes(path))
}

/** The code without its tests and without what is said about it. */
function bare(text) {
  return text
    .split(/^#\[cfg\(test\)\]\s*mod /m)[0]
    .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
}

/** What stands right after `name::`, also from a group such as `crate::{dsp::{N, T}, stats}`. */
function namedAfter(text, name) {
  const after = [...text.matchAll(new RegExp(String.raw`\b${name}::`, 'g'))].map(({ index, 0: all }) =>
    text.slice(index + all.length),
  )
  return after.flatMap((rest) => {
    if (rest[0] !== '{') return rest.match(/^\w+/) ?? []
    let depth = 0
    let group = ''
    for (const letter of rest) {
      if (letter === '{') depth += 1
      if (depth === 1 && letter !== '{') group += letter
      if (letter === '}') depth -= 1
      if (depth === 0) break
    }
    return group.split(',').flatMap((one) => one.match(/\w+/) ?? [])
  })
}

/** The files a Rust file names, in its own crate or in core. */
function usesOfRust(path, text) {
  const own = `${path.split('/src/')[0]}/src`
  const fileOf = (folder) => (name) => {
    const file = [`${folder}/${name}.rs`, `${folder}/${name}/mod.rs`].find((one) => existsSync(ROOT + one))
    // `crate::check(…)` is a function of the crate's first file.
    return file ?? `${own}/main.rs`
  }
  const modules = [...text.matchAll(/^mod (\w+);/gm)].map(([, name]) => name)
  return [
    ...namedAfter(text, 'meek_core').map(fileOf('crates/core/src')),
    ...[...namedAfter(text, 'crate'), ...modules].map(fileOf(own)),
  ]
}

/** The files a part of the page imports, however the import is written, and the workers it starts. */
function usesOfPage(path, text) {
  const imports = [...text.matchAll(/(?:\bfrom|\bimport|\bnew URL)\s*\(?\s*['"](\.\.?\/[^'"?]+)/g)]
  return imports.map(([, to]) => {
    const file = posix.join(posix.dirname(path), to)
    return [file, `${file}.ts`, `${file}.js`, `${file}/index.ts`].find((one) => isSource(one) && existsSync(ROOT + one))
  })
}

/** What each file uses, how long it is without its tests, and which test sits beside it. */
function readFiles() {
  const files = {}
  for (const path of sources()) {
    const text = read(path)
    const code = bare(text)
    const test = path.replace(/\.(ts|js)$/, '.test.$1')
    files[path] = {
      lines: text
        .split(/^#\[cfg\(test\)\]\s*mod /m)[0]
        .trimEnd()
        .split('\n').length,
      uses: path.endsWith('.rs') ? usesOfRust(path, code) : usesOfPage(path, code),
      test: test !== path && existsSync(ROOT + test) ? test : null,
      code,
    }
  }
  for (const [from, to] of DOORS) files[from]?.uses.push(to)
  for (const [path, file] of Object.entries(files)) {
    file.uses = [...new Set(file.uses)].filter((used) => files[used] && used !== path)
  }
  return files
}

/* ---------- the words ---------- */
const LINK = String.raw`\[([^\]]+)\]\(\.\.\/\.\.\/([^)]+)\)`
const ROW = new RegExp(String.raw`^\| ${LINK} \| (.+) \|$`)
const STEP = new RegExp(String.raw`^\d+\. ${LINK}((?: \x60[^\x60]+\x60)+) (.+)$`)
const plain = (text) => text.replaceAll('`', '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

/** The parts under a heading: a name for each smaller heading in it, and what is written there, block by block. */
function partsOf(page, heading) {
  const [, body = ''] = page.split(`\n## ${heading}\n`)
  const [mine] = body.split('\n## ')
  return mine
    .split('\n### ')
    .slice(1)
    .map((part) => {
      const [name, ...blocks] = part.split('\n\n').map((block) => block.trim())
      return { name, blocks: blocks.filter(Boolean) }
    })
}

/** Lines that must all look alike. Those that don't are `unread`. */
function readLines(blocks, like) {
  const lines = blocks.flatMap((block) => block.split('\n'))
  return {
    read: lines.map((line) => like.exec(line)).filter(Boolean),
    unread: lines.filter((line) => !like.test(line)),
  }
}

/** A numbered list of files, the names to look for in each, and what happens there. Then what is left to say. */
function list({ name, blocks }) {
  const isList = (block) => /^\d+\. /.test(block)
  const { read, unread } = readLines(blocks.filter(isList), STEP)
  const steps = read.map(([, short, path, names, what]) => ({
    short,
    path,
    names: [...names.matchAll(/`([^`]+)`/g)].map(([, one]) => one),
    what: plain(what),
  }))
  return { name, steps, unread, then: blocks.filter((block) => !isList(block)).map(plain) }
}

function table({ name, blocks }) {
  const [, , ...rows] = blocks.flatMap((block) => block.split('\n'))
  const { read, unread } = readLines(rows, ROW)
  return { name, unread, files: read.map(([, short, path, about]) => ({ short, path, about: plain(about) })) }
}

function readWords() {
  const page = read('docs/guides/map.md')
  return {
    places: partsOf(page, 'What each file does').map(table),
    happens: partsOf(page, 'What happens when you').map(list),
    change: partsOf(page, 'Where to change').map(list),
    arrows: [...page.matchAll(/^ {2}(\w+) --(?: ".*" --)?> (\w+)$/gm)].map(([, from, to]) => `${from} → ${to}`),
    links: [...page.matchAll(/\]\((\.\.?\/[^)#]+)\)/g)].map(([, to]) => posix.join('docs/guides', to)),
  }
}

/* ---------- do they agree? ---------- */
const cannotRead = ({ name, unread }) => unread.map((line) => `"${name}" has a line that can't be read: ${line}`)

function gapsInTables(files, places) {
  const told = places.flatMap((place) => place.files.map((file) => file.path))
  return [
    ...places.flatMap(cannotRead),
    ...Object.keys(files)
      .filter((path) => !told.includes(path))
      .map((path) => `${path} is not in the map`),
    ...told.filter((path) => !files[path]).map((path) => `${path} is in the map, but not in the code`),
    ...told.filter((path, i) => told.indexOf(path) !== i).map((path) => `${path} is in the map twice`),
  ]
}

const has = (code, name) => new RegExp(String.raw`(?<![\w$])${name.replace(/\W/g, '\\$&')}(?![\w$])`).test(code)

/** Two files are close if one uses the other, or if a third puts them together. */
function close(files, a, b) {
  if (a === b || files[a].uses.includes(b) || files[b].uses.includes(a)) return true
  return Object.values(files).some(({ uses }) => uses.includes(a) && uses.includes(b))
}

function gapsInList(files, part, { linked }) {
  const { name, steps } = part
  const known = steps.filter(({ path }) => files[path])
  const wrong = [
    ...cannotRead(part),
    ...(steps.length ? [] : [`"${name}" has no steps`]),
    ...steps.filter(({ path }) => !files[path]).map(({ path }) => `"${name}": there is no ${path}`),
    ...known.flatMap(({ path, names }) =>
      names.filter((one) => !has(files[path].code, one)).map((one) => `"${name}": ${path} has no ${one}`),
    ),
  ]
  if (!linked) return wrong
  const lost = known.filter(({ path }, i) => i && !known.slice(0, i).some((step) => close(files, step.path, path)))
  return [...wrong, ...lost.map(({ path }) => `"${name}": nothing before it leads to ${path}`)]
}

/** The chart shows every way one place uses another, and no other. */
function gapsInChart(files, places, arrows) {
  const placeOf = Object.fromEntries(places.flatMap(({ files: told }, i) => told.map(({ path }) => [path, CHART[i]])))
  const real = new Set()
  for (const [path, { uses }] of Object.entries(files)) {
    // The first file of the page opens everything else, so it says nothing about who uses whom.
    if (path === 'ui/src/main.ts' || !placeOf[path]) continue
    for (const used of uses)
      if (placeOf[used] && placeOf[used] !== placeOf[path]) real.add(`${placeOf[path]} → ${placeOf[used]}`)
  }
  return [
    ...[...real].filter((arrow) => !arrows.includes(arrow)).map((arrow) => `the chart leaves out ${arrow}`),
    ...arrows.filter((arrow) => !real.has(arrow)).map((arrow) => `the chart shows ${arrow}, which no file does`),
  ]
}

export function readCode() {
  const files = readFiles()
  const { places, arrows, happens, change, links } = readWords()
  const wrong = [
    ...gapsInTables(files, places),
    ...happens.flatMap((part) => gapsInList(files, part, { linked: true })),
    ...change.flatMap((part) => gapsInList(files, part, { linked: false })),
    ...gapsInChart(files, places, arrows),
    ...links.filter((to) => !existsSync(ROOT + to)).map((to) => `a link leads nowhere: ${to}`),
  ]
  return { files, places, happens, change, wrong }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { files, wrong } = readCode()
  const uses = Object.values(files).reduce((sum, file) => sum + file.uses.length, 0)
  console.log(wrong.length ? wrong.join('\n') : `the map fits: ${Object.keys(files).length} files, ${uses} uses`)
  process.exit(wrong.length ? 1 : 0)
}
