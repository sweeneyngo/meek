// the answer to a command on a low screen, as pictures: node answer.mjs <name> <line> <WxH> [query]
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
const jobs = process.argv.slice(2).map((x) => x.split('~'))
for (const [name, line, size, q = 'place=block'] of jobs) {
  const [width, height] = size.split('x').map(Number)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&${q}`)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  await page.locator('.mk-top__name').tap()
  await page.locator('.mk-pop button', { hasText: 'type a command' }).tap()
  await page.locator('.mk-last input').fill(line); await page.keyboard.press('Enter'); await page.waitForTimeout(700)
  await page.screenshot({ path: `out/${name}.png` })
  console.log(name, await page.evaluate(() => { const l = document.querySelector('.mk-last'), r = l.getBoundingClientRect(), t = document.querySelector('.mk-command__last'); return JSON.stringify([getComputedStyle(l).display, r.top, r.bottom, t.textContent, t.scrollWidth > t.clientWidth ? 'cut' : 'whole']) }))
  await ctx.close()
}
await browser.close()
