// Breaks the page's code one way at a time (scripts/ui-mutants.json) and requires its tests to fail. It changes your files
// and puts each back.
//   node scripts/ui-mutants.mjs [a word in their names]
// SINCE=origin/master runs only those that the changes since then could let through, and --list says which, without running
// any. GitHub runs parts of it side by side: PART=0/3 is the first of 3 equal parts, counted from 0.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LIST = 'scripts/ui-mutants.json'
const root = fileURLToPath(new URL('..', import.meta.url))
const git = (...words) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...words], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 26 })
const all = JSON.parse(readFileSync(root + LIST, 'utf8'))

/** These change how every mutant is built or tried. */
const EVERY = /^(ui\/(package\.json|pnpm-lock\.yaml|vite[\w.]*\.ts|tsconfig[\w.]*\.json)|scripts\/(ui-mutants\.mjs|wasm\.sh)|\.github\/workflows\/breaks\.yml)$/
/** A test, or what tests share. */
const TESTS = /^ui\/src\/.*(\.test\.ts|fixtures\.ts|fake-[\w-]+\.ts)$/

/** The mutants of every file that changed, those that are new in the list, and all when a test lost a line or got one that
 * turns a test off. More tests can't let a mutant through. */
function since(commit) {
  const base = git('merge-base', commit, 'HEAD').trim()
  const changed = git('diff', '--no-renames', '--numstat', base).trim().split('\n').map((line) => line.split('\t'))
  const files = new Set(changed.map(([, , path]) => path))
  const tests = changed.filter(([, , path]) => TESTS.test(path ?? ''))
  const weaker =
    tests.some(([, removed]) => removed !== '0') ||
    (tests.length > 0 && /^\+.*\.(skip|only|todo|skipIf|runIf)\b/m.test(git('diff', '-U0', base, '--', ...tests.map(([, , path]) => path))))
  if (weaker || [...files].some((path) => EVERY.test(path))) return all
  const old = new Set(JSON.parse(git('show', `${base}:${LIST}`)).map((m) => JSON.stringify(m)))
  return all.filter((m) => files.has(m.file) || !old.has(JSON.stringify(m)))
}

const words = process.argv.slice(2)
const only = words.find((word) => word !== '--list') ?? ''
const chosen = (process.env.SINCE ? since(process.env.SINCE) : all).filter((m) => m.name.includes(only))
if (words.includes('--list')) {
  for (const m of chosen) console.log(m.name)
  process.exit()
}
if (!chosen.length) {
  console.log(only || !process.env.SINCE ? `no mutant is called "${only}"` : `nothing that changed since ${process.env.SINCE} has a mutant`)
  process.exit(only || !process.env.SINCE ? 1 : 0)
}
const [part, parts] = (process.env.PART || '0/1').split('/').map(Number)
const mutants = chosen.filter((_, i) => i % parts === part)

/** One failing test is enough, so it stops there. */
const passes = (...what) => {
  try {
    execFileSync('pnpm', ['-s', 'vitest', ...what, '--bail=1'], { cwd: root + 'ui', stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
/** The tests that import the file first, which is quick. All of them before saying that none notices. */
const noticed = (file) => !passes('related', file.replace(/^ui\//, ''), '--run', '--passWithNoTests') || !passes('run')

if (!passes('run')) {
  console.log('BROKEN: the tests fail before anything is changed')
  process.exit(1)
}
let caught = 0
for (const m of mutants) {
  const path = root + m.file
  const original = readFileSync(path, 'utf8')
  if (original.split(m.old).length !== 2) {
    console.log(`STALE  ${m.name}: pattern not found exactly once`)
    continue
  }
  writeFileSync(path, original.replace(m.old, m.new))
  const missed = !noticed(m.file)
  writeFileSync(path, original)
  console.log(`${missed ? 'MISSED' : 'caught'} ${m.name}`)
  if (!missed) caught += 1
}
console.log(`${caught}/${mutants.length} UI mutants caught`)
process.exit(caught === mutants.length ? 0 : 1)
