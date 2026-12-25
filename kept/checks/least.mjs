// the least height at which an open block fits: node least.mjs <widths> <from-to-step> [pairs]
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const [widths, range, pairs = 'pixel', free = 'free'] = process.argv.slice(2)
const [from, to, step] = range.split('-').map(Number)
const BLOCKS = { eq: 'route=vintage&sel=0', eq1: 'route=simple&sel=0', gate: 'run=add gate', comp: 'route=simple', deess: 'route=serial&run=deess', drive: 'route=serial&run=drive', double: 'route=serial&run=double', split: 'route=parallel&run=split', verb: 'run=verb', echo: 'run=echo', fader: 'run=fader', 'echo matched': 'run=match,echo', 'verb matched': 'run=match,verb' }
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
const out = {}
for (const pair of pairs.split(',')) for (const [name, q] of Object.entries(BLOCKS)) {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log(name, e.message))
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&pair=${pair}&${q}`)
  await page.evaluate(() => document.fonts.ready)
  if (free === 'free') await page.addStyleTag({ content: '.mk-phone__page { min-height: 0 !important }' })
  await page.waitForTimeout(200)
  for (const width of widths.split(',').map(Number)) {
    const bad = []
    for (let height = from; height <= to; height += step) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(25)
      const r = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect(), mid = box(document.querySelector('.mk-middle'))
        const parts = [...document.querySelectorAll('.mk-open .mk-plot, .mk-open__row, .mk-hand, .mk-knob--thumb')].map((el) => [el.className, box(el)])
        let over = 0
        for (const [i, [, a]] of parts.entries()) {
          over = Math.max(over, a.bottom - mid.bottom, mid.top - a.top)
          for (const [, b] of parts.slice(i + 1)) {
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
            if (w > 1 && h > 1) over = Math.max(over, h)
          }
        }
        return { over: Math.round(over), knobs: document.querySelectorAll('.mk-knob--thumb').length, plot: Math.round(box(document.querySelector('.mk-open .mk-plot')).height), scrolls: document.querySelector('.mk-phone').scrollHeight - document.querySelector('.mk-phone').clientHeight }
      })
      if (r.over > 0) bad.push(height)
      ;(out[`${width} ${name} ${pair}`] ??= []).push([height, r.over, r.knobs, r.plot, r.scrolls])
    }
    const rows = out[`${width} ${name} ${pair}`]
    const fits = rows.filter((x) => x[1] === 0).map((x) => x[0]), lastBad = bad.at(-1)
    console.log(`${String(width).padStart(5)} ${name.padEnd(13)} ${pair.padEnd(8)} fits from ${lastBad == null ? 'the first height tried, ' + from : lastBad + step}${bad.length && fits.length && fits[0] < lastBad ? `, and at ${fits.filter((h) => h < lastBad).join(' ')}` : ''} | knobs ${[...new Set(rows.filter((x) => lastBad == null || x[0] > lastBad).map((x) => x[2]))].join('/')}`)
  }
  await page.close()
}
await browser.close()
