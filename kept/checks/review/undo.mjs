import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const t = await phone(b, {}); await t.tap(t.word('comp'), 200)
await t.page.evaluate(() => { window.ev = []; for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click', 'dblclick', 'contextmenu']) addEventListener(k, (e) => window.ev.push(k + ':' + (e.target.className || e.target.localName).toString().slice(0, 22) + (e.pointerId != null ? '#' + e.pointerId : '')), true) })
const take = () => t.page.evaluate(() => window.ev.splice(0).join(' '))
const k = await t.box(t.knob('mix')), cx = k.x + 45, cy = k.y + 45
for (const pause of [40, 40, 40, 400, 400, 400]) {
  const a = await t.knobText('mix')
  await t.drag(cx, cy, 0, 60, { steps: 12, wait: pause }); const m = await t.knobText('mix'); const e1 = await take()
  await t.tap('.mk-last > .mk-button', pause); const e2 = await take()
  console.log(`pause ${pause}: ${a} -> ${m} -> undo -> ${await t.knobText('mix')} | last ${await t.last()}\n     drag: ${e1}\n     undo: ${e2}`)
}
await t.ctx.close(); await b.close()
