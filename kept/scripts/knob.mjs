// How long a turn of a knob, a solve of the reverb and a whole recipe take in the page's core, for a four-minute song.
// node knob.mjs REPO MEEK LABEL
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [repo, meek, label] = process.argv.slice(2)
const { openRig, OFF } = await import(pathToFileURL(join(repo, 'docs/guides/core.mjs')))
const LAB = '/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original'
const home = mkdtempSync(join(LAB, 'home-'))
const run = (...args) => execFileSync(meek, args, { env: { ...process.env, MEEK_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
run('reference', 'demo', '--full', join(LAB, 'four/original.wav'), '--inst', join(LAB, 'four/inst.wav'))
run('check', 'demo', '--vocal', join(LAB, 'four/voice.wav'))
const rig = await openRig(join(home, 'songs/demo/rig.bin'))
const settings = { ...OFF, comp: null, level: 1.5 }
const time = (what, n) => {
  const took = []
  for (let k = 0; k < n; k++) { const start = performance.now(); what(k); took.push(performance.now() - start) }
  took.sort((a, b) => a - b)
  return `${took[n >> 1].toFixed(1)} ms (${took[0].toFixed(1)} to ${took[n - 1].toFixed(1)})`
}
time((k) => rig.play({ ...settings, level: k / 10 }), 5)
console.log(label.padEnd(9), 'a turn', time((k) => rig.play({ ...settings, level: k / 10 }), 25), '| the reverb', time(() => rig.solve(settings, 'room'), 3), '| a recipe', time(() => rig.recipe(), 3))
rmSync(home, { recursive: true })
