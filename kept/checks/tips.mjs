// the numbers along the top while a finger is on the picture: does the longest one fit?   node tips.mjs [pairs] [sizes]
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' }), pairs = (process.argv[2] || 'pixel').split(','), sizes = (process.argv[3] || '375x812,320x568,320x430,560x270,568x320').split(',')
let n = 0, bad = 0
for (const pair of pairs) for (const size of sizes) {
  const [width, height] = size.split('x').map(Number), ctx = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  for (const [run, what] of [['eq,eq + highshelf 12.7k +18 q0.5', '.mk-point.is-chosen'], ['eq,eq + lowshelf 120 -18 q0.5', '.mk-point.is-chosen'], ['eq,eq + bell 12.7k +18 q0.5', '.mk-point.is-chosen'], ['comp,comp threshold -14', '.mk-plot__level'], ['comp,comp threshold -47.5', '.mk-plot__level'], ['verb', '.mk-plot__time'], ['echo', '.mk-plot__time']]) {
    const page = await ctx.newPage(); page.on('pageerror', (e) => { bad++; console.log(e.message) })
    await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&run=${encodeURIComponent(run)}&pair=${pair}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(120)
    const r = await page.evaluate(async (what) => {
      const el = [...document.querySelectorAll(what.replace('.is-chosen', ''))].pop(); if (!el) return { no: true, last: document.querySelector('.mk-last')?.textContent }
      const q = el.getBoundingClientRect(), at = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: q.left + q.width / 2, clientY: q.top + q.height / 2 }
      el.dispatchEvent(new PointerEvent('pointerdown', at)); await new Promise((r) => setTimeout(r, 40))
      const key = document.querySelector('.mk-plot__key'), plot = document.querySelector('.mk-plot').getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(key)
      const t = [...key.querySelectorAll('span')].map((s) => { const g = document.createRange(); g.selectNodeContents(s); return g.getBoundingClientRect() }), k = key.getBoundingClientRect()
      const seen = [], cut = []
      for (const span of key.querySelectorAll('span')) for (const node of span.childNodes) { let at = 0
        for (const piece of node.data.split(' ')) { const g = document.createRange(); g.setStart(node, at); g.setEnd(node, at + piece.length); at += piece.length + 1; const q = g.getBoundingClientRect()
          if ((q.top + q.bottom) / 2 > k.bottom) continue; seen.push(piece); if (q.right > plot.right - 1.5 || g.getClientRects().length > 1) cut.push(piece) } }
      const out = { seen: seen.join(' '), cut: cut.join(' '), text: key.textContent, left: t[0].left - plot.left, room: plot.right - 2 - Math.max(...t.map((r) => r.right)), high: k.height, lines: Math.max(...t.map((r) => r.height)) }
      window.dispatchEvent(new PointerEvent('pointerup', at)); return out
    }, what)
    n++; if (!r.no) (globalThis.all ??= []).push([r.room, pair + ' ' + size + ' "' + r.seen + '"'])
    if (r.no || r.cut || r.seen.split(' ').length < (/^eq/.test(run) ? 3 : 2)) { bad++; console.log(pair, size, run, r.no ? 'nothing there: ' + r.last : `shows "${r.seen}", cut "${r.cut}"`) }
    await page.close()
  }
  await ctx.close()
}
for (const x of globalThis.all.sort((p, q) => p[0] - q[0]).slice(0, 5)) console.log('  ', x[1])
await b.close(); console.log(`${n} texts, ${bad} without room`)
