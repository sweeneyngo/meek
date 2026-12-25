import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
for (const pair of ['pixel', 'cockpit', 'code', 'terminal']) {
const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&pair=${pair}`)
await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400)
for (const line of ['compp ratio 3', 'comp foo 3', 'theme foo']) {
  await page.locator('.mk-top__name').tap(); await page.locator('.mk-pop button', { hasText: 'type a command' }).tap()
  await page.locator('.mk-last input').fill(line); await page.keyboard.press('Enter'); await page.waitForTimeout(200)
  console.log(pair, line, await page.evaluate(() => { const t = document.querySelector('.mk-command__last'), c = getComputedStyle(t), l = document.querySelector('.mk-last').getBoundingClientRect(), b = t.getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(t); const rects = [...r.getClientRects()]; return JSON.stringify({ client: t.clientHeight, scroll: t.scrollHeight, line: c.lineHeight, font: c.fontSize, last: [l.top, l.bottom], text: [b.top, b.bottom], glyphs: [Math.min(...rects.map((q) => q.top)), Math.max(...rects.map((q) => q.bottom))] }) }))
}
await page.close()
}
await browser.close()
