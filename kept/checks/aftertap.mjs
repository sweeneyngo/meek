// a quick drag, then a tap somewhere else: does the tap click? On an empty page, and on the drawing
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' })
for (const kind of ['empty page', 'drawing']) for (const step of [0, 16]) {
  const line = []
  for (const gap of [20, 70, 150, 300, 500]) { let got = 0
    for (let i = 0; i < 6; i++) {
      const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage()
      if (kind === 'drawing') { await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&sel=1`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(200) }
      else await page.setContent('<meta name=viewport content="width=device-width"><style>div{position:absolute;left:100px;top:300px;width:90px;height:90px;touch-action:none;background:#ccc}button{position:absolute;left:40px;top:700px;width:200px;height:60px}</style><div></div><button class=t>x</button>')
      const cdp = await ctx.newCDPSession(page), send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
      const at = kind === 'drawing' ? await page.locator('.mk-knob--thumb').nth(1).boundingBox() : { x: 100, y: 300, width: 90, height: 90 }, x = at.x + at.width / 2, y = at.y + at.height / 2
      await page.evaluate(() => { window.got = 0; addEventListener('click', () => window.got++, true) })
      await send('touchStart', [[x, y]]); for (let k = 1; k <= 4; k++) { await send('touchMove', [[x + 6 * k, y - 20 * k]]); if (step) await page.waitForTimeout(step) }
      await send('touchEnd', []); await page.waitForTimeout(gap)
      const to = kind === 'drawing' ? await page.locator('.mk-command__last').boundingBox() : { x: 40, y: 700, width: 200, height: 60 }
      await page.touchscreen.tap(to.x + to.width / 2, to.y + to.height / 2); await page.waitForTimeout(60)
      got += (await page.evaluate(() => window.got)) > 0 ? 1 : 0; await ctx.close()
    }
    line.push(`${gap} ms: ${got}/6`)
  }
  console.log(`${kind}, ${step ? 'a drag of ' + 4 * step + ' ms' : 'a drag of no time'}: a tap clicks after ${line.join(', ')}`)
}
await b.close()
