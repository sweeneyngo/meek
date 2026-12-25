import { chromium, phone, url } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
{
  const ctx = await b.newContext({ viewport: { width: 1512, height: 773 } }); const p = await ctx.newPage()
  await p.goto(url('base', 'screen=bench')); await p.waitForTimeout(500); await p.locator('.mk-block__name').first().click()
  const q = await p.locator('.mk-point').first().boundingBox(); const n = await p.locator('.mk-point').count(); await p.mouse.dblclick(q.x + 8, q.y + 8); await p.waitForTimeout(200)
  console.log('base, wide, mouse: double-click on a point: points', n, '->', await p.locator('.mk-point').count(), await p.locator('.mk-command__last').innerText())
  await ctx.close()
}
const u = (t, k) => t.knob(k).getAttribute('aria-valuenow').then(Number)
{
  const t = await phone(b, {}); await t.tap(t.word('comp'), 150)
  const k = await t.box(t.knob('mix')); const cx = k.x + k.width / 2, cy = k.y + 45
  console.log('knob box', JSON.stringify(k))
  const reset = async () => { await t.tap('.mk-last > .mk-button', 40) }
  for (const [name, dx, dy] of [['down 60', 0, 60], ['down 150', 0, 150], ['up 60 at the top of its range', 0, -60], ['left 60', -60, 0], ['left-down 45 deg', -60, 59], ['wobble 7', 0, 7], ['wobble 9', 0, 9]]) {
    const from = await u(t, 'mix'); await t.drag(cx, cy, dx, dy, { steps: 12 }); const to = await u(t, 'mix'); console.log(`  mix ${name}: ${from} -> ${to} | last ${await t.last()} | hand ${await t.hand()}`)
    if (to !== from) await reset()
  }
  // an arc: up, drifting left
  const g = await t.box(t.knob('threshold')); const ax = g.x + 40, ay = g.y + 60
  const arc = async (name, pts) => { const from = await t.knobText('threshold'); await t.send('touchStart', [[ax, ay]]); for (const [x, y] of pts) { await t.send('touchMove', [[ax + x, ay + y]]); await t.page.waitForTimeout(8) } const mid = await t.knobText('threshold'); await t.send('touchEnd', []); await t.page.waitForTimeout(60); console.log(`  threshold ${name}: ${from} -> ${mid}`); await reset() }
  await arc('down 60 straight', [[0, 10], [0, 30], [0, 60]])
  await arc('down 60 drifting right 40', [[1, 10], [15, 30], [40, 60]])
  await arc('sets off sideways, then up 80', [[10, 0], [14, -40], [16, -80]])
  await arc('up and back to the start', [[0, -20], [0, -60], [0, -20], [0, 0]])
  // cancel by the phone
  await t.drag(ax, ay, 0, 70, { end: 'touchCancel' }); console.log('  threshold after a cancelled drag:', await t.knobText('threshold'), '| last', await t.last())
  // swipe fast over the knobs starting at a knob
  console.log('  scrolled?', await t.page.evaluate(() => [scrollY, document.querySelector('.mk-phone').scrollTop]))
  await t.ctx.close()
}
{
  console.log('=== every knob of every block, up 60 and one step up/down (375x812)')
  const t = await phone(b, { q: 'screen=phone&run=add deess,add drive,add gate,add double,add split' })
  const words = (await t.page.locator('.mk-path__word').allInnerTexts())
  console.log('  path', words.join(' '), '| wider than the phone:', await t.page.locator('.mk-path').evaluate((e) => [e.scrollWidth, e.clientWidth]))
  for (const w of words.filter((x) => !['vocal', 'mix', 'eq'].includes(x))) {
    await t.word(w).scrollIntoViewIfNeeded(); await t.tap(t.word(w), 150)
    const ks = await t.page.locator('.mk-knob--thumb .mk-knob__label').allInnerTexts(), out = []
    for (const k of ks) {
      const q = await t.box(t.knob(k)), a = await t.knobText(k)
      await t.tap(t.knob(k), 20)
      const steps = []
      for (let i = 0; i < 3; i++) { await t.tap('.mk-hand button:nth-of-type(3)', 25); steps.push(await t.knobText(k)) }
      for (let i = 0; i < 3; i++) { await t.tap('.mk-hand button:nth-of-type(1)', 25) }
      const c = await t.knobText(k)
      out.push(`${k}: ${a} +++ ${steps.join(', ')}${c === a ? '' : ' --- ' + c}`)
    }
    console.log('  ' + w + ' | ' + out.join(' | '))
  }
  console.log('  errors', t.errors)
  await t.ctx.close()
}
await b.close()
