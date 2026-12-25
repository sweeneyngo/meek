// the number of every knob of every kind of block: pressed, is it the one selected, and is the line taken as it stands?
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' })
let n = 0, bad = 0
for (const [open, name] of [['run=comp', 'comp'], ['route=vintage&run=eq.1', 'eq vintage?'], ['run=verb', 'verb'], ['run=echo', 'echo'], ['run=fader', 'fader'], ['add=gate', 'gate'], ['add=deess', 'deess'], ['add=drive', 'drive'], ['add=double', 'double'], ['route=parallel&run=split', 'split'], ['route=parallel&run=comp.2', 'comp.2'], ['run=eq', 'eq'], ['route=vintage&sel=1', 'vintage 1'], ['route=vintage&sel=2', 'vintage 2'], ['route=serial&sel=2', 'serial 2']]) {
  const add = open.match(/^add=(.*)/)?.[1]
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage()
  page.on('pageerror', (e) => { bad++; console.log(name, e.message) }); page.setDefaultTimeout(4000)
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&${add ? 'run=add ' + add : open}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300)
  const title = await page.locator('.mk-top__name .mk-label').textContent(), knobs = await page.locator('.mk-knob--thumb').evaluateAll((k) => k.map((x) => x.getAttribute('aria-label')))
  const lines = []
  for (const label of knobs) {
    const knob = page.locator(`.mk-knob--thumb[aria-label="${label}"]`), was = await knob.getAttribute('aria-valuetext')
    await knob.tap(); await page.waitForTimeout(40); await page.locator('.mk-hand__value').tap(); await page.waitForTimeout(80)
    const line = await page.evaluate(() => { const i = document.querySelector('.mk-last input'); return i && { all: i.value, sel: i.value.slice(i.selectionStart, i.selectionEnd) } })
    await page.keyboard.press('Enter'); await page.waitForTimeout(80)
    const now = await knob.getAttribute('aria-valuetext'), wrong = await page.evaluate(() => { const l = document.querySelector('.mk-command__last'); return l.className.includes('wrong') ? l.textContent : '' })
    n++
    const ok = line && !wrong && now === was && line.sel && was.replace(/[^\d.]/g, '').includes(line.sel.replace(/[^\d.]/g, ''))
    if (!ok) bad++
    lines.push(`${ok ? 'ok ' : 'BAD'} ${label}: ${was} → "${line?.all}" [${line?.sel}] → ${now} ${wrong}`)
  }
  console.log(`== ${title} (${name})\n   ${lines.join('\n   ')}`)
  await ctx.close()
}
console.log(`${n} numbers, ${bad} bad`)
await b.close()
