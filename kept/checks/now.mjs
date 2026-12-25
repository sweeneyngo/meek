import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const browser = await chromium.launch({ channel: 'chrome' })
for (const [which, dir] of [['now', root]])
  for (const size of ['480x470', '559x599', '560x599', '640x480', '700x560', '1079x599', '800x600', '1000x700', '560x270']) {
    const [width, height] = size.split('x').map(Number)
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' })
    await page.goto(`file://${dir}docs/style-guide/prototype/index.html?screen=phone&place=block&route=simple`)
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300)
    await page.screenshot({ path: `out/${which}-${size}.png` })
    await page.close()
  }
await browser.close()
