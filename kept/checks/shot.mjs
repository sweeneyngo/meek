// node shot.mjs <out-prefix> <WxH> <query>...   one picture per query
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const [prefix, size, ...queries] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
const browser = await chromium.launch({ channel: 'chrome' })
let bad = 0
for (const [i, q] of queries.entries()) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { bad++; console.log(q, 'pageerror', e.message) })
  page.on('console', (m) => { if (m.type() === 'error') { bad++; console.log(q, 'console', m.text()) } })
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?${q}`, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${prefix}-${i}.png` })
  await ctx.close()
}
await browser.close()
console.log(bad ? bad + ' errors' : 'no errors')
