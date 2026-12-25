// typed on the wide screen, before the branch and on it
import { chromium, url } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
for (const v of ['base', 'branch']) for (const [q, lines] of [['screen=bench&run=fader', ['fader pan centre', 'fader pan 30', 'fader pan 30 L', 'fader pan 30l', 'fader pan -30']], ['screen=bench&route=parallel&run=split', ['split lane-a -3db', 'split lane-b -10db', 'split lane-a']]]) {
  const c = await b.newContext({ viewport: { width: 1512, height: 773 }, reducedMotion: 'reduce' }), p = await c.newPage(); p.setDefaultTimeout(4000)
  await p.goto(url(v, q), { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400)
  for (const line of lines) {
    await p.locator('.mk-command__last').first().click(); await p.locator('.mk-command input').first().fill(line); await p.keyboard.press('Enter'); await p.waitForTimeout(120)
    const r = await p.evaluate(() => ({ last: document.querySelector('.mk-command__last').textContent, wrong: document.querySelector('.mk-command__last').className.includes('wrong'), knobs: [...document.querySelectorAll('.mk-knob')].map((k) => k.textContent.replace(/\s+/g, ' ')).join(' ; ') }))
    console.log(v.padEnd(6), line.padEnd(20), r.wrong ? 'REFUSED' : 'taken  ', r.last, '|', r.knobs.slice(0, 120))
  }
  await c.close()
}
await b.close()
