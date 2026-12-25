// The page's report from rig.bin against the command's own `check --mix`, on a loud master of the demo song.
// node page-against-check.mjs REPO MEEK
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [repo, meek] = process.argv.slice(2)
const { openRig, OFF } = await import(pathToFileURL(join(repo, 'docs/guides/core.mjs')))
const files = '/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95/target/guides/files'
const home = mkdtempSync('/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/home-')
const run = (...args) => execFileSync(meek, args, { env: { ...process.env, MEEK_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
let [same, other] = [0, []]
for (const [full, off] of [['full.wav', 'off.wav'], ['loud.wav', 'loud-off.wav'], ['loud-320.mp3', 'loud-off.wav'], ['loud.m4a', 'loud-off.wav']]) {
  run('reference', 'demo', '--full', join(files, full), '--inst', join(files, off))
  const said = run('check', 'demo', '--mix', join(files, full)).toString().split('\n')
  const { report: page } = (await openRig(join(home, 'songs/demo/rig.bin'))).play(OFF)
  for (const row of [...page.dynamics, ...page.space]) {
    const line = said.find((one) => one.trim().startsWith(row.label))
    const [, yours] = line.slice(line.indexOf(row.label) + row.label.length).trim().split(/\s+/)
    const here = row.yours === null || Number.isNaN(row.yours) ? 'nan' : Number(row.yours).toFixed(1)
    const fits = Math.abs(yours - here) < 0.11 || yours === here
    fits && line.trimEnd().endsWith(row.advice) ? same++ : other.push(`${full}: command "${line.trim()}", page "${here} ${row.advice}"`)
  }
}
console.log(`${same} readings the same, ${other.length} not`)
other.forEach((one) => console.log('  ' + one))
rmSync(home, { recursive: true })
