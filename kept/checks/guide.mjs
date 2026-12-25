// the guide itself and the wide program: do they open without an error, and how does the phone's part of the guide look
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
let bad = 0
const open = async (q) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (e) => { bad++; console.log(q, 'pageerror', e.message) })
  page.on('console', (m) => { if (m.type() === 'error') { bad++; console.log(q, 'console', m.text()) } })
  await page.goto(`file://${root}docs/style-guide/prototype/index.html${q}`, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
  return page
}
for (const q of ['?screen=bench', '?screen=focus', '?screen=review', '?screen=console', '?screen=library', '?screen=look']) { const p = await open(q); await p.close() }
const page = await open('')
const head = page.locator('h2', { hasText: /^Phone$/i }).first()
await head.scrollIntoViewIfNeeded()
const words = page.locator('section', { has: head }).last()
for (const way of ['path', 'words', 'page']) {
  await words.getByRole('button', { name: way, exact: true }).click()
  await page.waitForTimeout(300)
  await words.screenshot({ path: `@HERE@/out/guide-${way}.png` })
}
// a mouse on the phone in the guide: a knob turns, and the wide page does not scroll
const knob = page.locator('.guide-screen .mk-phone [role=slider]').first()
console.log('knobs in the long way', await knob.count())
await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(500)
await browser.close()
console.log(bad ? bad + ' errors' : 'no errors')
