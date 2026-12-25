// What the three ways cost in room and presses.
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
for (const [width, height] of [[375, 812], [375, 635], [320, 568], [412, 915]]) for (const way of ['path', 'words', 'page']) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&way=${way}&place=block`)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  const r = await page.evaluate(() => {
    const h = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? Math.round(r.height) : 0 }
    const m = document.querySelector('.mk-middle')
    const knobs = [...document.querySelectorAll('.mk-knob--thumb')].map((k) => k.getBoundingClientRect())
    const next = [...document.querySelectorAll('.mk-step__open')].find((b) => /verb/.test(b.getAttribute('aria-label')))
    return { fixed: innerHeight - m.clientHeight, middle: m.clientHeight, long: m.scrollHeight, screens: +(m.scrollHeight / m.clientHeight).toFixed(1), picture: h('.mk-plot'), knobs: knobs.length, inView: knobs.filter((k) => k.bottom <= m.getBoundingClientRect().bottom + 1 && k.top >= m.getBoundingClientRect().top - 1).length, open: h('.mk-open'), nextRow: next && Math.round(next.getBoundingClientRect().top - m.getBoundingClientRect().bottom) }
  })
  let presses = 0
  if (way === 'words') { await page.locator('.mk-path button', { hasText: 'chain' }).tap(); presses++; await page.locator('.mk-step__open').nth(2).tap(); presses++ }
  if (way === 'path') { await page.locator('.mk-path button', { hasText: 'verb' }).tap(); presses++ }
  if (way === 'page') { await page.locator('.mk-step__open').nth(2).tap(); presses++ }
  console.log(width + 'x' + height, way.padEnd(5), JSON.stringify(r), `presses to verb: ${presses}, now ${await page.evaluate(() => document.querySelector('.mk-hand__value .is-dim')?.textContent)}`)
  await ctx.close()
}
await browser.close()
