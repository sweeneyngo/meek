import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' }), page = await b.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })
await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&run=eq`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400)
console.log(await page.evaluate(() => { const p = document.querySelector('.mk-plot'), r = p.getBoundingClientRect(); return `plot ${r.left}+${r.width}, inner ${p.clientWidth}` })); console.log(await page.evaluate(() => [...document.querySelectorAll('.mk-plot__axis')].map((e) => { const r = e.getBoundingClientRect(), k = e.firstElementChild.getBoundingClientRect(), s = getComputedStyle(e), p = getComputedStyle(e, '::before'); return `${e.textContent} outer ${r.left.toFixed(1)}+${r.width.toFixed(1)} top ${r.top.toFixed(1)} h ${r.height.toFixed(1)} | inner ${k.left.toFixed(1)}+${k.width.toFixed(1)} top ${k.top.toFixed(1)} h ${k.height.toFixed(1)} | ${s.display} ${s.flexWrap} ${s.height} lh ${s.lineHeight} align ${s.alignContent}/${s.alignItems} | before ${p.content} ${p.width} ${p.height} ${p.display}` }).join('\n')))
await page.screenshot({ path: '@HERE@/out/axis-eq.png', clip: { x: 0, y: 44, width: 320, height: 200 } })
await b.close()
