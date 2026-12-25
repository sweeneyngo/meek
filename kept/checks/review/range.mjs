import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
for (const w of [320, 360, 375, 390, 412, 480, 560]) {
  const t = await phone(b, { w, h: 600, q: 'screen=phone&place=block', motion: 'reduce' })
  const bad = []
  for (let h = 280; h <= 460; h += 10) {
    await t.page.setViewportSize({ width: w, height: h }); await t.page.waitForTimeout(90)
    const r = await t.page.evaluate(() => {
      const box = (s) => document.querySelector(s)?.getBoundingClientRect(), hand = box('.mk-hand'), out = []
      if (!hand) return 'no hand'
      for (const e of [...document.querySelectorAll('.mk-knob--thumb'), document.querySelector('.mk-path'), document.querySelector('.mk-styles')].filter(Boolean)) {
        const q = e.getBoundingClientRect(), x = Math.min(hand.right, q.right) - Math.max(hand.left, q.left), y = Math.min(hand.bottom, q.bottom) - Math.max(hand.top, q.top)
        if (x > 3 && y > 3) out.push(Math.round(y))
      }
      const kn = document.querySelectorAll('.mk-knob--thumb').length
      return out.length ? `${Math.max(...out)}px over ${out.length}` : `ok(${kn})`
    })
    bad.push(`${h}:${r}`)
    if ((w === 320 && h === 360) || (w === 412 && h === 360)) await t.shot(`range-${w}x${h}`)
  }
  console.log(w, bad.join('  '))
  await t.ctx.close()
}
// the same through a fresh page, to be sure that it is not the resizing
for (const [w, h] of [[360, 360], [412, 360], [412, 400], [320, 380]]) { const t = await phone(b, { w, h, q: 'screen=phone&place=block', motion: 'reduce' }); await t.shot(`fresh-${w}x${h}`); await t.ctx.close() }
await b.close()
