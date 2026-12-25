// the pictures with an axis at many tempos and widths: does a label stick out, is one cut, how many are left?
import { createRequire } from 'node:module'
const root = process.argv[2] || '@TREE@/'
const { chromium } = createRequire('@TREE@/ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' }), pairs = (process.argv[3] || 'pixel').split(',')
let n = 0, bad = 0; const line = {}
for (const pair of pairs) for (const [width, height] of [[375, 812], [320, 568], [560, 270], [412, 915]]) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage()
  page.on('pageerror', (e) => { bad++; console.log(e.message) })
  for (const block of ['verb', 'echo', 'eq']) {
    await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&run=${block}&pair=${pair}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(200)
    for (const bpm of block === 'eq' ? [128] : [40, 60, 75, 90, 97, 110, 120, 128, 131, 133, 135, 140, 150, 160, 174, 190, 220, 260]) {
      if (block !== 'eq') await page.evaluate((bpm) => { const l = document.querySelector('.mk-phone'); l.focus() }, bpm)
      if (block !== 'eq') { await page.keyboard.press(':'); await page.locator('.mk-last input').fill('bpm ' + bpm); await page.keyboard.press('Enter'); await page.waitForTimeout(50) }
      const r = await page.evaluate(() => { const p = document.querySelector('.mk-phone'), plot = document.querySelector('.mk-plot').getBoundingClientRect(), out = [], left = []
        for (const e of document.querySelectorAll('.mk-plot__axis')) { const t = document.createRange(); t.selectNodeContents(e); const q = [...t.getClientRects()].filter((r) => r.width > 0).pop(), c = e.getBoundingClientRect(); if (!q) continue
          const hid = getComputedStyle(e).overflow === 'hidden' && (q.top + q.bottom) / 2 >= c.bottom; if (hid) continue; left.push(e.textContent); if (q.right > plot.right + 0.5) out.push(`"${e.textContent}" ${(q.right - plot.right).toFixed(1)} px out`) }
        return { wide: p.scrollWidth - p.clientWidth, high: p.scrollHeight - p.clientHeight, out, left: left.join(' ') } })
      n++; if (r.wide || r.high || r.out.length) { bad++; if (bad < 25) console.log(`${pair} ${width}x${height} ${block} at ${bpm}: page ${r.wide} wider, ${r.high} higher; ${r.out.join(', ')}`) }
      ;(line[`${width} ${block}`] ??= new Set()).add(r.left)
    }
  }
  await ctx.close()
}
console.log(`${n} pictures, ${bad} findings`); if (pairs.length === 1) for (const [k, v] of Object.entries(line)) console.log('  ', k, '|', [...v].join(' | '))
await b.close()
