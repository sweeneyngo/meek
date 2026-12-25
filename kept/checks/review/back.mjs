import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const where = async (t) => `url ${t.page.url().slice(0, 12)} | title ${await t.title()} | list open ${await t.page.locator('.mk-pop').count()} | typing ${await t.page.locator('.mk-last input').count()} | hist ${await t.page.evaluate(() => JSON.stringify(history.state))}`
{
  console.log('=== E. the way back with something open')
  let t = await phone(b, {})
  await t.tap('.mk-top__name'); console.log('  list of the mix open:', await where(t))
  await t.page.goBack({ timeout: 3000 }).catch((e) => console.log('goBack', e.message.slice(0, 60))); await t.page.waitForTimeout(150)
  console.log('  after back:', await where(t).catch((e) => 'gone: ' + e.message.slice(0, 60)))
  await t.ctx.close()
  t = await phone(b, {})
  await t.tap(t.word('comp')); await t.tap('.mk-top__name'); console.log('  list of comp open:', await where(t))
  await t.page.goBack(); await t.page.waitForTimeout(150); console.log('  after back:', await where(t))
  await t.tap(t.word('comp')); await t.tap('.mk-command__last'); console.log('  typing in comp:', await where(t))
  await t.page.goBack(); await t.page.waitForTimeout(150); console.log('  after back:', await where(t)); await t.shot('back-typing')
  await t.ctx.close()
}
{
  console.log('=== F. pressing twice, quickly')
  for (const gap of [60, 120, 200]) {
    const t = await phone(b, {})
    await t.tap(t.word('comp')); await t.tap('.mk-deck__song')
    const c = await t.box('.mk-top__close')
    await t.tapAt(c.x + 22, c.y + 22, gap); await t.tapAt(c.x + 22, c.y + 22, 150)
    console.log(`  cross of the song twice, ${gap} ms apart:`, await where(t), '| last', await t.last(), '| comp off:', await t.page.locator('.mk-power.is-on').count() === 0)
    await t.ctx.close()
  }
  let t = await phone(b, {})
  await t.tap(t.word('comp')); await t.tap('.mk-top__name'); await t.tap(t.page.locator('.mk-pop button', { hasText: '+ after' })); console.log('  + after comp:', await where(t))
  const g = await t.box(t.page.locator('.mk-menu button', { hasText: 'drive' }))
  await t.tapAt(g.x + 60, g.y + 20, 80); await t.tapAt(g.x + 60, g.y + 20, 150)
  console.log('  drive pressed twice:', await where(t), '| last', await t.last(), '| path', (await t.page.locator('.mk-path').innerText()).replace(/\s+/g, ' '))
  await t.shot('drive-twice')
  await t.page.goBack(); await t.page.waitForTimeout(150); console.log('  back after adding:', await where(t))
  await t.ctx.close()
  t = await phone(b, {})
  await t.tap(t.page.locator('.mk-top__name')); await t.tap(t.page.locator('.mk-pop button', { hasText: 'songs' }))
  console.log('  songs:', await where(t)); await t.shot('songs')
  await t.tap(t.page.locator('.mk-rows button', { hasText: 'harbour' })); console.log('  harbour pressed:', await where(t), '| last', await t.last())
  await t.tap(t.page.locator('.mk-top__name')); await t.tap(t.page.locator('.mk-pop button', { hasText: 'songs' }))
  await t.tap(t.page.locator('.mk-rows button', { hasText: 'kite' })); console.log('  kite pressed:', await where(t), '| last', await t.last())
  await t.ctx.close()
}
await b.close()
