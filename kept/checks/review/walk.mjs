import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const ways = process.argv.slice(2)
for (const way of ways) for (const [w, h] of [[375, 812], [320, 568], [812, 375]]) {
  const t = await phone(b, { q: 'screen=phone&way=' + way, w, h }), id = `walk-${way}-${w}x${h}`
  const see = async (what) => { console.log('  ' + what.padEnd(34), '|', await t.title(), '| last', await t.last(), t.errors.length ? '| ERR ' + t.errors.splice(0) : '') }
  console.log(`=== ${way} ${w}x${h}`)
  try {
    await t.tap('.mk-top__name'); await t.tap(t.page.locator('.mk-pop button', { hasText: 'songs' })); await see('songs')
    await t.tap(t.page.getByText('new song', { exact: true })); await see('new song'); await t.shot(id + '-1new')
    console.log('   buttons of the files as a screen reader hears them:', await t.page.locator('.mk-form__file button').evaluateAll((a) => a.map((x) => x.getAttribute('aria-label') + ' / ' + x.textContent)))
    await t.tap(t.page.locator('.mk-form__file button').nth(1), 100); await see('off-vocal picked')
    await t.tap(t.page.locator('.mk-form input').first(), 150); await t.shot(id + '-2typing')
    console.log('   while typing a name: button "listen to it" in view:', await t.page.getByText('listen to it').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight }))
    await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(150); await see('Enter in the name'); await t.shot(id + '-3vocal')
    const go = t.page.getByText('pick a file', { exact: true })
    if (await go.count()) { await go.scrollIntoViewIfNeeded(); await t.tap(go, 200); await see('picked a file'); await t.shot(id + '-4busy'); await t.page.waitForTimeout(1500); await see('after listening') }
    await t.shot(id + '-5chain')
    const verb = t.page.locator('.mk-step', { hasText: 'verb' }).locator('.mk-step__open')
    if (await verb.count()) { await verb.scrollIntoViewIfNeeded(); await t.tap(verb, 150); await see('verb from its row'); await t.shot(id + '-6verb') }
    await t.tap(t.page.locator('.mk-top__end .mk-button')); await t.page.waitForTimeout(400); await see('match, half way'); await t.page.waitForTimeout(700); await t.shot(id + '-7flash'); await t.page.waitForTimeout(1300); await see('after match'); await t.shot(id + '-8after')
  } catch (e) { console.log('  STOPPED', e.message.split('\n')[0]); await t.shot(id + '-stopped') }
  await t.ctx.close()
}
await b.close()
