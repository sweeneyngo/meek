import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const names = (t) => t.page.locator('.mk-knob--thumb').evaluateAll((a) => a.map((x) => x.querySelector('.mk-knob__label').textContent + ' ' + x.getAttribute('aria-valuetext') + (x.classList.contains('is-chosen') ? '*' : '')).join(', '))
const pts = (t) => t.page.locator('.mk-point').evaluateAll((a) => a.map((x) => { const r = x.getBoundingClientRect(); return (x.classList.contains('is-chosen') ? '*' : '') + x.getAttribute('aria-label') + ` @${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)} ${Math.round(r.width)}x${Math.round(r.height)}` }))
const tip = (t) => t.page.locator('.mk-plot__key').innerText().then((s) => s.replace(/\n/g, ' '))
for (const [w, h] of [[375, 812], [320, 568], [320, 454], [812, 375]]) {
  const t = await phone(b, { q: 'screen=phone&run=match', w, h })
  console.log(`=== ${w}x${h}`)
  await t.tap(t.word('eq'), 120)
  console.log('  points', JSON.stringify(await pts(t))); console.log('  knobs', await names(t), '| rows:', (await t.page.locator('.mk-open__row').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ')))
  const c = async (n) => { const q = await t.box(t.page.locator('.mk-point').nth(n)); return [q.x + q.width / 2, q.y + q.height / 2] }
  // off-centre drag: keeps its distance
  let [x, y] = await c(2); const before = [x, y]
  await t.drag(x + 14, y - 12, 30, 24, { hold: async () => { console.log('  dragging point 3 by 30,24 from 14,-12 beside it. top of the picture:', JSON.stringify(await tip(t)), '| in hand', await t.hand()); await t.shot(`eq-drag-${w}x${h}`) } })
  const after = await c(2); console.log('  point 3 moved by', (after[0] - before[0]).toFixed(1), (after[1] - before[1]).toFixed(1), '| last', await t.last())
  // cancel
  ;[x, y] = await c(2); await t.drag(x, y, 40, -40, { end: 'touchCancel' }); const back = await c(2); console.log('  cancelled drag: moved by', (back[0] - x).toFixed(1), (back[1] - y).toFixed(1), '| last', await t.last())
  // double press on a point
  const n0 = await t.page.locator('.mk-point').count(); [x, y] = await c(3); await t.tapAt(x, y, 70); await t.tapAt(x, y, 200)
  console.log('  point 4 pressed twice: points', n0, '->', await t.page.locator('.mk-point').count(), '| last', await t.last())
  // double press on the picture
  const p = await t.box('.mk-plot'); await t.tapAt(p.x + p.width * 0.5, p.y + 12, 70); await t.tapAt(p.x + p.width * 0.5, p.y + 12, 200)
  console.log('  empty spot pressed twice: points', await t.page.locator('.mk-point').count(), '| last', await t.last(), '| knobs', await names(t))
  // remove the last band
  const rows = t.page.locator('.mk-open__row')
  const lastBand = t.page.locator('.mk-open__row .mk-words[aria-label="Bands"] button').last(); await lastBand.scrollIntoViewIfNeeded(); await t.tap(lastBand)
  const rm = t.page.getByText('remove', { exact: true }).last(); await rm.scrollIntoViewIfNeeded(); await t.tap(rm, 150)
  console.log('  last band removed: knobs', JSON.stringify(await names(t)), '| in hand', await t.hand(), '| chosen point', (await pts(t)).filter((s) => s[0] === '*').length, '| last', await t.last()); await t.shot(`eq-removed-${w}x${h}`)
  console.log('  errors', t.errors)
  await t.ctx.close()
}
await b.close()
