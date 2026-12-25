// every word of the table in a row of the chain, at the narrowest: does it stay inside?
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
page.on('pageerror', (e) => console.log('pageerror', e.message))
const WORDS = 'dull harsh hollow honky thin muddy squashed uneven dry,too_dry,too_wet too_short too_long too_dark too_bright too_narrow too_wide missing not_in_the_original different too_quiet too_loud jumps_around too_soft too_sharp too_clean too_rough match close by_ear off'.split(/[ ,]/).map((w) => w.replaceAll('_', ' '))
let bad = 0
for (const pair of process.argv.slice(2).length ? process.argv.slice(2) : ['pixel']) {
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=chain&pair=${pair}`)
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250)
  for (const word of WORDS) {
    const r = await page.evaluate((word) => {
      const row = document.querySelectorAll('.mk-step')[3], says = row.querySelector('.mk-step__says'), [w] = says.children
      w.textContent = word
      const a = row.getBoundingClientRect(), b = says.getBoundingClientRect(), p = row.querySelector('.mk-power').getBoundingClientRect()
      return { row: Math.round(a.height), says: Math.round(b.height), over: Math.round(Math.max(b.bottom - a.bottom, a.top - b.top, w.scrollWidth + b.left - p.left)) }
    }, word)
    if (r.over > 0) { bad++; console.log(pair, word, JSON.stringify(r)) }
    if (word === 'not in the original' && pair === 'pixel') await page.screenshot({ path: 'out/words.png' })
  }
}
await browser.close()
console.log('words', WORDS.length, 'bad', bad)
