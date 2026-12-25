// `part chorus` and its like once every score has come in, on both
import { chromium, url } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const open = async (v) => { const c = await b.newContext({ viewport: { width: 1512, height: 773 }, reducedMotion: 'reduce' }); const p = await c.newPage(); await p.goto(url(v, 'screen=bench'), { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1500); return p }
const two = [await open('base'), await open('branch')]
const html = (p) => p.evaluate(() => document.getElementById('root').innerHTML.replace(/data-slot="[^"]*"/g, '').replace(/ --[xy]: [\d.-]+cq[hw];/g, '').replace(/<canvas[^>]*>/g, '<canvas>'))
for (const line of ['part chorus', 'part bridge', 'part verse']) {
  for (const p of two) { await p.locator('.mk-command__last').first().click(); await p.locator('.mk-command input').first().fill(line); await p.keyboard.press('Enter') }
  await Promise.all(two.map((p) => p.waitForFunction(() => !/<span>\.\.\.<\/span>/.test(document.getElementById('root').innerHTML), null, { timeout: 8000 })))
  await Promise.all(two.map((p) => p.waitForTimeout(700)))
  const [x, y] = await Promise.all(two.map(html)), [s, t] = await Promise.all(two.map((p) => p.screenshot()))
  if (x !== y) { const cut = (s) => s.replace(/></g, '>\n<').split('\n'), A = cut(x), B = cut(y); let n = 0; for (let i = 0; i < Math.max(A.length, B.length) && n < 6; i++) if (A[i] !== B[i]) { n++; console.log(`   line ${i} of ${A.length}/${B.length}\n     base   ${(A[i] || '').slice(0, 330)}\n     branch ${(B[i] || '').slice(0, 330)}`) } }
  console.log(line, '| html', x === y ? 'same' : 'differs', '| pixels', s.equals(t) ? 'same' : 'differ', '|', await Promise.all(two.map((p) => p.locator('.mk-command__last').first().innerText())))
}
await b.close()
