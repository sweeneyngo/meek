// everything that can be dragged, pulled to each corner: all of it has to stay inside its picture, 44 px large, cover no neighbour, and not jump when it is taken again
import { createRequire } from 'node:module'
const root = process.argv[2] || '@TREE@/'
const { chromium } = createRequire('@TREE@/ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' }), pairs = (process.argv[4] || 'pixel').split(',')
let n = 0, bad = 0
for (const pair of pairs) for (const [width, height] of (process.argv[3] || '375x812,320x430,568x320').split(',').map((x) => x.split('x').map(Number)))
  for (const [name, q, what] of [['eq', 'place=block&sel=0&run=match,eq 2 on', '.mk-point'], ['comp', 'place=block&sel=1', '.mk-plot__level'], ['verb', 'place=block&run=verb', '.mk-plot__time, .mk-plot__level'], ['echo', 'place=block&run=echo', '.mk-plot__time, .mk-plot__level'], ['gate', 'place=block&run=add gate', '.mk-plot__time, .mk-plot__level'], ['deess', 'place=block&run=add deess', '.mk-plot__time, .mk-plot__level'], ['double', 'place=block&run=add double', '.mk-plot__time, .mk-plot__level'], ['song', 'place=song', '.mk-lift']]) {
    const ctx = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage()
    page.on('pageerror', (e) => { bad++; console.log(name, e.message) })
    await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&${q}&pair=${pair}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250)
    const cdp = await ctx.newCDPSession(page), send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
    const count = await page.locator(what).count()
    for (let i = 0; i < Math.min(count, 3); i++) for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const h = page.locator(what).nth(i), q = await h.boundingBox().catch(() => null); if (!q) continue
      const x = Math.min(width - 2, Math.max(2, q.x + q.width / 2)), y = q.y + q.height / 2, X = dx < 0 ? 1 : width - 1, Y = dy < 0 ? 1 : height - 1
      await send('touchStart', [[x, y]]); for (let k = 1; k <= 6; k++) { await send('touchMove', [[x + ((X - x) * k) / 6, y + ((Y - y) * k) / 6]]); await page.waitForTimeout(12) } await send('touchEnd', []); await page.waitForTimeout(90)
      const r = await page.evaluate(({ what, i }) => {
        const box = document.querySelector('.mk-phone'), own = document.querySelectorAll(what)[i], o = own.getBoundingClientRect(), pic = own.parentElement, p = pic.getBoundingClientRect(), l = p.left + pic.clientLeft, t = p.top + pic.clientTop, over = [], css = getComputedStyle(own)
        for (const e of document.querySelectorAll('.mk-phone button, .mk-phone select, .mk-phone [role=slider]')) {
          if (e === own || own.contains(e) || e.matches(what)) continue
          const q = e.getBoundingClientRect(); if (!q.width || q.right <= 0 || q.left >= innerWidth || q.bottom > innerHeight + 1) continue
          const hits = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((fx) => [0.1, 0.3, 0.5, 0.7, 0.9].map((fy) => document.elementFromPoint(q.left + q.width * fx, q.top + q.height * fy))), taken = hits.filter((h) => h && (h === own || own.contains(h))).length
          if (taken) over.push(`${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 24)} ${taken * 4} %`)
        }
        const mark = own.querySelector('span')?.getBoundingClientRect() ?? { left: o.left, right: o.right, top: o.top + parseFloat(css.borderTopWidth), bottom: o.bottom - parseFloat(css.borderBottomWidth) }
        const out = (r) => Math.max(l - r.left, t - r.top, r.right - (l + pic.clientWidth), r.bottom - (t + pic.clientHeight))
        return { wide: box.scrollWidth - box.clientWidth, high: box.scrollHeight - box.clientHeight, at: [o.left, o.top, o.right, o.bottom].map(Math.round).join(), out: out(o), markOut: out(mark), least: Math.min(o.width, o.height), over, says: document.querySelector('.mk-command__last')?.textContent, x: (o.left + o.right) / 2, y: (o.top + o.bottom) / 2 }
      }, { what, i })
      const own = what !== '.mk-point' || (await page.evaluate((i) => document.querySelectorAll('.mk-point')[i].classList.contains('is-chosen'), i)) // another one may lie on the same spot
      // take it again where it is now: nothing may change until the finger has gone further than a wobble
      await page.waitForTimeout(320); const say = () => page.evaluate(() => document.querySelector('.mk-hand__value .mk-hand__number, .mk-lift span')?.textContent + '|' + [...document.querySelectorAll('.mk-knob--thumb, .mk-lift')].map((k) => k.getAttribute('aria-valuetext') || k.textContent).join())
      const was = await say(), sx = Math.min(width - 2, Math.max(2, r.x)); await send('touchStart', [[sx, r.y]]); await send('touchMove', [[sx - 9 * dx, r.y - 9 * dy]]); await page.waitForTimeout(60); const now = await say(); await send('touchCancel', []); await page.waitForTimeout(60)
      n++
      const wrong = [r.wide > 0 && `page ${r.wide} px wider`, r.high > 0 && `page ${r.high} px higher`, r.out > 0.6 && `${r.out.toFixed(1)} px of it outside`, r.markOut > 0.6 && `what is drawn is ${r.markOut.toFixed(1)} px outside`, r.least < 43.9 && `only ${r.least.toFixed(1)} px`, r.over.length && 'covers ' + r.over.join(', '), own && was.split('|')[1] !== now.split('|')[1] && `jumps from ${was.split('|')[1]} to ${now.split('|')[1]}`].filter(Boolean)
      if (wrong.length) { bad++; console.log(`${pair} ${width}x${height} ${name} ${i + 1} to ${dx < 0 ? 'left' : 'right'} ${dy < 0 ? 'top' : 'bottom'}: ${wrong.join('; ')} | at ${r.at} | ${r.says}`) }
    }
    if (process.argv[5]) await page.screenshot({ path: `${process.argv[5]}-${name}-${width}x${height}.png` })
    await ctx.close()
  }
console.log(`${n} pulls to a corner, ${bad} findings`)
await b.close()
