import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
{ // once more, fresh: values of a band typed by pressing the number; what is selected, what comes out
  for (const [label, key] of [['gain', '-3'], ['frequency', '500']]) {
    const t = await phone(b, { q: 'screen=phone&place=block&sel=0&run=match,eq 2 on' })
    const nums = t.page.locator('.mk-bands button, .mk-open button').filter({ hasText: /^2$/ }); if (await nums.count()) await t.tap(nums.first(), 150)
    await t.tap(t.knob(label), 170); const before = await t.knobText(label)
    await t.tap(t.page.locator('.mk-hand button[aria-label^="Type a value"], .mk-hand [aria-label^="Type a value"]').first(), 250)
    const line = await t.page.evaluate(() => { const i = document.querySelector('.mk-command input, .mk-last input'); return i ? { v: i.value, picked: i.value.slice(i.selectionStart, i.selectionEnd) } : null })
    await t.page.keyboard.type(key); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(250)
    console.log(label, '| before', before, '| line opens', JSON.stringify(line), '| typed', key, '| after', await t.knobText(label), '| last', await t.last(), t.errors)
    await t.ctx.close()
  }
}
{ // the cross twice, and the flag whose knob is behind more, fresh once more
  const t = await phone(b, { q: 'screen=phone&place=block' })
  await t.tap(t.page.locator('.mk-strip canvas, .mk-strip [role=slider], .mk-strip [aria-label^="The song"]').first(), 250); console.log('title', await t.title())
  const c = await t.page.locator('.mk-top__close').boundingBox(), x = c.x + c.width / 2, y = c.y + c.height / 2
  await t.tapAt(x, y, 120); await t.tapAt(x, y, 250); console.log('cross twice →', await t.title(), '| last', await t.last()); await t.ctx.close()
}
{ const t = await phone(b, { q: 'screen=phone&place=block', w: 320, h: 568 })
  await t.tap(t.page.locator('.mk-open__end').first(), 250); const m = await t.page.locator('.mk-plot__level').first().boundingBox()
  await t.drag(m.x + 20, m.y + m.height / 2, 0, 20, { hold: async () => console.log('flag held, 320x568 | picture says', (await t.text('.mk-plot__tip, .mk-plot__legend'))?.replace(/\n/g, ' '), '| hand', await t.hand(), '| flag', await t.text('.mk-plot__level')) })
  console.log('let go | last', await t.last(), '| hand', await t.hand()); await t.ctx.close() }
{ // refused below 600
  const t = await phone(b, { q: 'screen=phone&place=block', w: 375, h: 553 })
  await t.tap('.mk-top__name', 150); await t.tap(t.page.locator('.mk-pop button', { hasText: 'type a command' }), 250)
  await t.page.keyboard.press('Control+A'); await t.page.keyboard.type('compp ratio 3'); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(250)
  console.log('refused at 375x553 | anything on the screen?', await t.page.evaluate(() => [...document.querySelectorAll('.mk-phone *')].filter((e) => e.children.length === 0 && e.getClientRects().length && /compp|no block|!/.test(e.textContent)).map((e) => e.textContent)), '| hidden line', await t.page.locator('.mk-command__last').innerText().catch(() => null) ?? await t.page.locator('.mk-last').textContent())
  await t.ctx.close() }
await b.close()
