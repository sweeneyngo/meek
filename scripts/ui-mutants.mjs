import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MUTANTS = JSON.parse(readFileSync(new URL('./ui-mutants.json', import.meta.url), 'utf8'))
const root = fileURLToPath(new URL('..', import.meta.url))
let caught = 0
for (const m of MUTANTS) {
  const path = root + m.file
  const original = readFileSync(path, 'utf8')
  if (original.split(m.old).length !== 2) {
    console.log(`STALE  ${m.name}: pattern not found exactly once`)
    continue
  }
  writeFileSync(path, original.replace(m.old, m.new))
  try {
    execSync('pnpm -s vitest run', { cwd: root + 'ui', stdio: 'ignore' })
    console.log(`MISSED ${m.name}`)
  } catch {
    console.log(`caught ${m.name}`)
    caught += 1
  } finally {
    writeFileSync(path, original)
  }
}
console.log(`${caught}/${MUTANTS.length} UI mutants caught`)
process.exit(caught === MUTANTS.length ? 0 : 1)
