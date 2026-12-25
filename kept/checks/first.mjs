import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1512, height: 773 }, reducedMotion: 'reduce' })
page.on('pageerror', (e) => console.log('pageerror', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()))
page.on('requestfailed', (r) => console.log('failed', r.url(), r.failure()?.errorText))
await page.goto('file://' + root + 'docs/style-guide/prototype/index.html?screen=bench', { waitUntil: 'networkidle' })
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(500)
await page.screenshot({ path: '@HERE@/bench-now.png' })
console.log(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family)))
await browser.close()
