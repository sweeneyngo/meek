// the row in hand when the echo's time turns into a note and back: what changes its width?
import { createRequire } from 'node:module'
const root = process.argv[2] || '@TREE@/'
const { chromium } = createRequire('@TREE@/ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' })
for (const pair of (process.argv[3] || 'sharp,square,pixel').split(',')) for (const [width, height] of [[320, 568], [375, 812]]) {
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage()
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&route=vintage&run=echo&pair=${pair}`)
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400)
  const look = () => page.evaluate(() => { const row = document.querySelector('.mk-hand'); return [...row.children].map((k) => { const r = k.getBoundingClientRect(); return `${k.className.replace(/mk-/g, '').slice(0, 22) || k.localName}[${k.textContent}] ${r.left.toFixed(2)}+${r.width.toFixed(2)}` }).join('  |  ') })
  await page.locator('.mk-dials [role=slider][aria-label$="time"]').tap(); await page.waitForTimeout(150)
  console.log(`${pair} ${width}x${height}\n  ${await look()}`)
  for (let i = 0; i < 3; i++) { if (!(await page.locator('.mk-hand__note').count())) { console.log('  no note here'); break }; await page.locator('.mk-hand__note').tap(); await page.waitForTimeout(150); console.log('  ' + await look()) }
  await ctx.close()
}
await b.close()
