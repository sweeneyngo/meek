// one screen as it is, with the rows of its knobs: low.mjs <WxH> <query> <picture>
import { createRequire } from 'node:module'
const root = process.argv[5] || '@TREE@/'
const { chromium } = createRequire('@TREE@/ui/package.json')('playwright')
const [width, height] = process.argv[2].split('x').map(Number)
const b = await chromium.launch({ channel: 'chrome' }), page = await b.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&${process.argv[3]}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300)
console.log(await page.evaluate(() => [...document.querySelectorAll('.mk-dials .mk-knob--thumb')].map((k) => { const r = k.getBoundingClientRect(); return `${k.className.replace(/mk-/g, '')} ${r.left.toFixed(0)},${r.top.toFixed(0)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}: ` + [...k.querySelectorAll('*')].filter((e) => [...e.childNodes].some((t) => t.nodeType === 3 && t.data.trim())).map((e) => { const g = document.createRange(); g.selectNodeContents(e); const q = g.getBoundingClientRect(), s = getComputedStyle(e); return `"${e.textContent}" ${q.left.toFixed(0)}..${q.right.toFixed(0)} at ${q.top.toFixed(1)}..${q.bottom.toFixed(1)} lh ${s.lineHeight} ${s.position}` }).join(' ; ') }).join('\n')))
await page.screenshot({ path: process.argv[4] })
await b.close()
