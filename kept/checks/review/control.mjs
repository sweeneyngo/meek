import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
const p = await ctx.newPage()
await p.setContent('<meta name=viewport content="width=device-width"><style>div{position:absolute;left:100px;top:100px;width:200px;height:200px;background:#ccc;touch-action:none}button{position:absolute;left:100px;top:500px;width:100px;height:60px}</style><div></div><button>go</button>')
await p.evaluate(() => { window.n = 0; document.querySelector('button').onclick = () => window.n++ })
const cdp = await ctx.newCDPSession(p), send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q[0], y: q[1], id: i })) })
for (const pause of [20, 40, 80, 120, 160, 200, 300]) {
  let ok = 0
  for (let r = 0; r < 3; r++) {
    const n = await p.evaluate(() => window.n)
    await send('touchStart', [[200, 200]]); for (let i = 1; i <= 12; i++) { await send('touchMove', [[200, 200 + i * 5]]); await p.waitForTimeout(8) } await send('touchEnd', [])
    await p.waitForTimeout(pause); await send('touchStart', [[150, 530]]); await send('touchEnd', []); await p.waitForTimeout(350)
    if ((await p.evaluate(() => window.n)) === n + 1) ok++
  }
  console.log(`empty page, ${pause} ms after a drag: ${ok} of 3 presses arrive`)
}
await ctx.close()
const t = await phone(b, {}); await t.tap(t.word('comp'), 300)
const k = await t.box(t.knob('mix'))
for (const pause of [40, 80, 120, 160, 200, 300]) {
  let ok = 0
  for (let r = 0; r < 3; r++) {
    const a = await t.knobText('mix'); await t.drag(k.x + 45, k.y + 45, 0, 60, { steps: 12, wait: pause }); await t.tap('.mk-last > .mk-button', 350)
    if ((await t.knobText('mix')) === a) ok++; else await t.tap('.mk-last > .mk-button', 350)
  }
  console.log(`the drawing, ${pause} ms after a drag: ${ok} of 3 undos arrive`)
}
await b.close()
