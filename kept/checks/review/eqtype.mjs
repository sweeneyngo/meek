import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const t = await phone(b, { q: 'screen=phone&run=match' })
await t.tap(t.word('eq')); await t.page.waitForTimeout(100)
const names = () => t.page.locator('.mk-knob--thumb').evaluateAll((a) => a.map((x) => x.querySelector('.mk-knob__label').textContent + ' ' + x.getAttribute('aria-valuetext')).join(', '))
console.log('bands', (await t.page.locator('.mk-open__row').first().innerText()).replace(/\s+/g, ' '))
await t.tap(t.page.locator('.mk-open__row button', { hasText: /^2$/ }))
console.log('band 2:', await names())
for (const [knob, typed] of [['gain', '-3'], ['frequency', '500'], ['q', '2']]) {
  await t.tap(t.knob(knob))
  const before = await names()
  await t.tap('.mk-hand__value'); await t.page.waitForTimeout(80)
  const line = await t.page.locator('.mk-last input').evaluate((e) => ({ value: e.value, selected: e.value.slice(e.selectionStart, e.selectionEnd) }))
  if (knob === 'gain') await t.shot('eq-type')
  await t.page.keyboard.type(typed); const now = await t.page.locator('.mk-last input').inputValue()
  await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(120)
  console.log(`${knob}: line ${JSON.stringify(line.value)}, selected ${JSON.stringify(line.selected)}; typed ${typed} -> ${JSON.stringify(now)}\n    before ${before}\n    after  ${await names()} | last ${await t.last()}`)
}
// the same for a compressor, to compare
await t.tap(t.word('comp')); await t.tap(t.knob('ratio')); await t.tap('.mk-hand__value'); await t.page.waitForTimeout(80)
await t.page.keyboard.type('3:1'); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(100)
console.log('comp ratio typed 3:1 ->', await t.knobText('ratio'), '| last', await t.last(), t.errors)
await t.ctx.close(); await b.close()
