import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const lifts = (t) => t.page.evaluate(() => [...document.querySelectorAll('.mk-lift, .mk-song button, .mk-song [role=slider]')].map((e) => { const q = e.getBoundingClientRect(); return `${(e.getAttribute('aria-label') || e.innerText || e.className).replace(/\s+/g, ' ')} @${Math.round(q.left + q.width / 2)},${Math.round(q.top + q.height / 2)}` }))
{
  console.log('== the song: a lift dragged, then the phone takes the finger')
  const t = await phone(b, { q: 'screen=phone&place=song' })
  console.log((await lifts(t)).join('\n'))
  const flag = t.page.locator('.mk-lift').first()
  if (await flag.count()) {
    const q = await flag.boundingBox(), x = q.x + q.width / 2, y = q.y + q.height / 2
    console.log('before      ', (await lifts(t))[0], '| last', await t.last())
    await t.drag(x, y, 0, -50, { end: 'touchCancel' }); console.log('cancelled   ', (await lifts(t))[0], '| last', await t.last())
    await t.drag(x, y, 0, -50, {}); console.log('let go      ', (await lifts(t))[0], '| last', await t.last())
  }
  await t.shot('lift'); console.log('errors', t.errors); await t.ctx.close()
}
{
  console.log('== turning the phone with a long chain: is the open word in view?')
  const t = await phone(b, { q: 'screen=phone&route=parallel' })
  await t.tap(t.word('echo'), 200)
  const seen = () => t.page.evaluate(() => { const p = document.querySelector('.mk-path').getBoundingClientRect(), all = [...document.querySelectorAll('.mk-path button')], e = all.find((x) => x.querySelector('.is-here, .is-chosen, [aria-current]') || x.matches('.is-here, .is-chosen, [aria-current]')); if (!e) return 'no word marked: ' + all.map((x) => x.className).join(',').slice(0, 200); const q = e.getBoundingClientRect(); return `${e.innerText.trim()} ${Math.round(q.left)}..${Math.round(q.right)} of ${Math.round(p.left)}..${Math.round(p.right)} ${q.left >= p.left - 1 && q.right <= p.right + 1 ? 'in view' : 'OUT OF VIEW'}` })
  console.log('upright 375 ', await seen())
  for (const [w, h] of [[812, 375], [375, 812], [320, 568], [568, 320], [375, 812]]) { await t.page.setViewportSize({ width: w, height: h }); await t.page.waitForTimeout(250); console.log(`${w}x${h}`.padEnd(12), await seen()) }
  await t.ctx.close()
}
for (const way of ['words', 'page']) {
  console.log(`== way=${way}: add a gate, undo`)
  const t = await phone(b, { q: `screen=phone&way=${way}` })
  const say = async (w) => console.log('  ' + w.padEnd(26), '| root', await t.alive(), '|', (await t.title() || '').slice(0, 60), '| last', await t.last(), t.errors.length ? '| ERR ' + t.errors.splice(0)[0].slice(0, 120) : '')
  await say('open')
  const add = t.page.getByText('+ add a block').first()
  if (await add.count()) { await add.scrollIntoViewIfNeeded(); await t.tap(add, 150); await say('+ add a block')
    const g = t.page.locator('.mk-menu button', { hasText: 'gate' }).first()
    if (await g.count()) { await g.scrollIntoViewIfNeeded(); await t.tap(g, 150); await say('gate'); const u = t.page.locator('.mk-last > .mk-button').first(); if (await u.count() && await u.isVisible()) { await t.tap(u, 150); await say('undo') } } }
  await t.shot(`way-${way}`); await t.ctx.close()
}
await b.close()
