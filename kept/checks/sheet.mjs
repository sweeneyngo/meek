// node sheet.mjs <out-prefix> <name>...   the row of phones of each name, as one picture
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const [prefix, ...names] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
let bad = 0
for (const name of names) {
  const page = await browser.newPage({ viewport: { width: 2200, height: 1000 }, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => { bad++; console.log(name, 'pageerror', e.message) })
  page.on('console', (m) => { if (m.type() === 'error') { bad++; console.log(name, 'console', m.text()) } })
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?phones=${name}`, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
  await page.locator('.guide-phones').screenshot({ path: `${prefix}-${name}.png` })
  await page.close()
}
await browser.close()
console.log(bad ? bad + ' errors' : 'no errors')
