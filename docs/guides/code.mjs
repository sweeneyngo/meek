// Reads meek's source and the words about it in map.md, and says where the two no longer agree.
//   node docs/guides/code.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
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
/** The names of the five places in map.md's chart. */
const CHART = { see: 0, knows: 1, cli: 2, web: 3, core: 4 }

/* ---------- the code ---------- */
const inFolder = (folder, kind) =>
  readdirSync(ROOT + folder)
    .filter((name) => kind.test(name))
    .map((name) => `${folder}/${name}`)
const isTest = (path) => /\.test\.|fixtures|fake-|\.d\.ts$/.test(path)

function sources() {
  const rust = ['core', 'cli', 'web'].flatMap((crate) => inFolder(`crates/${crate}/src`, /\.rs$/))
  const page = ['ui/src', 'ui/src/components'].flatMap((folder) => inFolder(folder, /\.(ts|vue)$/))
  return [...rust, ...page].filter((path) => !LEFT_OUT.includes(path) && !isTest(path))
}

/** The files a Rust file names, in its own crate or in core. */
function usesOfRust(path, text) {
  const own = dirname(path)
  const modules = [...text.matchAll(/^mod (\w+);/gm)].map(([, name]) => name)
  const named = [
    ...[...text.matchAll(/\bmeek_core::(\w+)/g)].map(([, name]) => `crates/core/src/${name}.rs`),
    ...[...text.matchAll(/\bcrate::(\w+)/g)].map(([, name]) => `${own}/${name}.rs`),
    ...modules.map((name) => `${own}/${name}.rs`),
  ]
  // `crate::check(…)` is a function of the crate's first file.
  return named.map((file) => (existsSync(ROOT + file) ? file : `${own}/main.rs`))
}

function usesOfPage(path, text) {
  const imports = [...text.matchAll(/(?:^import [^\n]*from |new URL\()'(\.\.?\/[^'?]+)'/gm)]
  return imports.map(([, to]) => {
    const file = posix.join(dirname(path), to)
    return /\.(ts|vue|wasm)$/.test(file) ? file : `${file}.ts`
  })
}

/** What each file uses, how long it is without its tests, and which test sits beside it. */
function readFiles() {
  const files = {}
  for (const path of sources()) {
    const text = read(path)
    const uses = path.endsWith('.rs') ? usesOfRust(path, text) : usesOfPage(path, text)
    const test = path.replace(/\.ts$/, '.test.ts')
    files[path] = {
      lines: text
        .split(/^#\[cfg\(test\)\]/m)[0]
        .trimEnd()
        .split('\n').length,
      uses,
      test: test !== path && existsSync(ROOT + test) ? test : null,
      text,
    }
  }
  for (const [from, to] of DOORS) files[from].uses.push(to)
  for (const [path, file] of Object.entries(files)) {
    file.uses = [...new Set(file.uses)].filter((used) => files[used] && used !== path)
  }
  return files
}

/* ---------- the words ---------- */
const LINK = String.raw`\[([^\]]+)\]\(\.\.\/\.\.\/([^)]+)\)`
const plain = (text) => text.replaceAll('`', '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

/** The parts under a heading: `{ name, body }` for every smaller heading in it. */
function partsOf(page, heading) {
  const [, body = ''] = page.split(`\n## ${heading}\n`)
  const [mine] = body.split('\n## ')
  return mine
    .split('\n### ')
    .slice(1)
    .map((part) => ({ name: part.slice(0, part.indexOf('\n')), body: part.slice(part.indexOf('\n')) }))
}

/** A numbered list of files, the names to look for in each, and what happens there. */
function list({ name, body }) {
  const step = new RegExp(String.raw`^\d+\. ${LINK}((?: \x60[^\x60]+\x60)+) (.+)$`, 'gm')
  const steps = [...body.matchAll(step)].map(([, short, path, names, what]) => ({
    short,
    path,
    names: [...names.matchAll(/`([^`]+)`/g)].map(([, one]) => one),
    what: plain(what),
  }))
  const numbered = body.match(/^\d+\. /gm)?.length ?? 0
  const then = body
    .split('\n\n')
    .filter((text) => text.trim() && !/^\s*\d+\. /.test(text))
    .map((text) => plain(text.trim()))
  return { name, steps, then, unread: numbered - steps.length }
}

function readWords() {
  const page = read('docs/guides/map.md')
  const row = new RegExp(String.raw`^\| ${LINK} \| (.+) \|$`, 'gm')
  const places = partsOf(page, 'What each file does').map(({ name, body }) => ({
    name,
    files: [...body.matchAll(row)].map(([, short, path, about]) => ({ short, path, about: plain(about) })),
  }))
  const arrows = [...page.matchAll(/^ {2}(\w+) --(?: ".*" --)?> (\w+)$/gm)].map(([, from, to]) => `${from} → ${to}`)
  return {
    places,
    arrows,
    happens: partsOf(page, 'What happens when you').map(list),
    change: partsOf(page, 'Where to change').map(list),
    links: [...page.matchAll(/\]\((\.\.?\/[^)#]+)\)/g)].map(([, to]) => posix.join('docs/guides', to)),
  }
}

/* ---------- do they agree? ---------- */
function gapsInTable(files, places) {
  const told = places.flatMap((place) => place.files.map((file) => file.path))
  return [
    ...Object.keys(files)
      .filter((path) => !told.includes(path))
      .map((path) => `${path} is not in the map`),
    ...told.filter((path) => !files[path]).map((path) => `${path} is in the map, but not in the code`),
    ...told.filter((path, i) => told.indexOf(path) !== i).map((path) => `${path} is in the map twice`),
  ]
}

const has = (text, name) => new RegExp(String.raw`(?<![\w$])${name.replace(/\W/g, '\\$&')}(?![\w$])`).test(text)

/** Two files are close if one uses the other, or if a third puts them together. */
function close(files, a, b) {
  if (a === b || files[a].uses.includes(b) || files[b].uses.includes(a)) return true
  return Object.values(files).some(({ uses }) => uses.includes(a) && uses.includes(b))
}

function gapsInList(files, { name, steps, unread }, { linked }) {
  const known = steps.filter(({ path }) => files[path])
  const wrong = [
    ...(unread || !steps.length ? [`"${name}" has a line that can't be read`] : []),
    ...steps.filter(({ path }) => !files[path]).map(({ path }) => `"${name}": there is no ${path}`),
    ...known.flatMap(({ path, names }) =>
      names.filter((one) => !has(files[path].text, one)).map((one) => `"${name}": ${path} has no ${one}`),
    ),
  ]
  if (!linked) return wrong
  const lost = known.filter(({ path }, i) => i && !known.slice(0, i).some((step) => close(files, step.path, path)))
  return [...wrong, ...lost.map(({ path }) => `"${name}": nothing before it leads to ${path}`)]
}

/** The chart shows every way one place uses another, and no other. */
function gapsInChart(files, places, arrows) {
  const placeOf = Object.fromEntries(places.flatMap((place, i) => place.files.map(({ path }) => [path, i])))
  const names = Object.keys(CHART)
  const real = new Set()
  for (const [path, { uses }] of Object.entries(files)) {
    for (const used of uses) {
      const [from, to] = [placeOf[path], placeOf[used]]
      // The first file of the page opens everything else, so it says nothing about who uses whom.
      if (from !== to && path !== 'ui/src/main.ts') real.add(`${names[from]} → ${names[to]}`)
    }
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
    ...gapsInTable(files, places),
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
