// the same steps on several pages of each version: how often does the corner of the chosen block come out differently?
import { createHash } from 'node:crypto'
import { chromium, url } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const mid = async (p, sel, n = 0) => { const q = await p.locator(sel).nth(n).boundingBox(); return [q.x + q.width / 2, q.y + q.height / 2] }
const pull = async (p, x, y, dx, dy) => { await p.mouse.move(x, y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8); await p.mouse.up() }
const seen = {}
for (let round = 0; round < 4; round++) for (const v of ['base', 'branch']) {
  const c = await b.newContext({ viewport: { width: 1512, height: 773 }, reducedMotion: 'reduce' }), p = await c.newPage()
  await p.goto(url(v, 'screen=bench'), { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500)
  await p.locator('.mk-block__name').nth(0).click()
  const q = await p.locator('.mk-plot').boundingBox(); await p.mouse.dblclick(q.x + q.width * 0.6, q.y + q.height * 0.35); await p.waitForTimeout(200)
  for (let i = 0; i < 5; i++) {
    const [x, y] = await mid(p, '.mk-point', 1); await pull(p, x, y, 6 + i, -4); await p.waitForTimeout(120 + 60 * i); await p.mouse.move(5, 400)
    await p.locator('.mk-point').nth(1).focus(); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150)
    const shot = await p.screenshot({ clip: { x: 495, y: 588, width: 12, height: 14 } }), id = createHash('md5').update(shot).digest('hex').slice(0, 6)
    ;((seen[id] ??= {})[v] ??= 0), seen[id][v]++
  }
  await c.close()
}
console.log(seen)
await b.close()
