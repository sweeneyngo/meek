import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const vis = (t, sel) => t.page.locator(sel).evaluateAll((a) => a.filter((x) => x.offsetParent !== null || x.getClientRects().length).length)
const type = async (t, line) => {
  if (await t.page.locator('.mk-last .mk-command__last').isVisible().catch(() => false)) await t.tap('.mk-command__last')
  else { await t.tap('.mk-top__name'); await t.tap(t.page.locator('.mk-pop button', { hasText: 'type a command' })) }
  await t.page.waitForTimeout(60)
  await t.page.locator('.mk-last input').fill(line)
  await t.page.waitForTimeout(60)
  const hints = (await t.page.locator('.mk-command__list button').allInnerTexts()).map((s) => s.replace(/\n/g, ' - '))
  await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(100)
  return hints
}
const visibleText = (t) => t.page.evaluate(() => [...document.querySelectorAll('.mk-phone__page > *')].filter((e) => e.getClientRects().length).map((e) => e.className + ': ' + e.innerText.replace(/\s+/g, ' ').slice(0, 70)))
{
  console.log('=== D. a refused command')
  for (const [w, h] of [[375, 812], [375, 553], [812, 375], [320, 568]]) {
    const t = await phone(b, { w, h })
    await t.tap(t.word('comp'))
    await type(t, 'compp ratio 3')
    const wrong = await t.page.evaluate(() => { const e = document.querySelector('.mk-command__last'); return e ? { text: e.innerText, seen: e.getClientRects().length > 0, wrong: e.className } : null })
    console.log(`${w}x${h}`, JSON.stringify(wrong)); await t.shot(`refused-${w}x${h}`)
    await type(t, 'comp threshold -20')
    console.log('   then comp threshold -20:', await t.knobText('threshold'), '| last seen:', (await vis(t, '.mk-command__last')) > 0)
    await t.ctx.close()
  }
}
{
  console.log('=== H. typed things, on 375x812 in mix')
  const t = await phone(b, {})
  for (const line of ['verb', 'layout focus', 'new song foo', 'vocal take-03.wav', 'readings', 'songs', 'look', 'eq 1 off', 'eq 1 highshelf', 'eq 1 dynamic', 'dup comp', 'mv comp 1', 'eq 1 120 q0.9', 'eq 1 +3', 'bpm 120', 'redo', 'play']) {
    const hints = await type(t, line)
    console.log(' ', line.padEnd(20), '| last:', (await t.last()), '| title:', await t.title(), '| hints:', JSON.stringify(hints.slice(0, 3)))
  }
  console.log(' errors', t.errors)
  await t.ctx.close()
}
await b.close()
