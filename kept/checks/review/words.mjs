import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
for (const [w, h] of [[375, 812], [320, 568]]) {
  const t = await phone(b, { which: 'words', w, h })
  console.log(w, h, await t.page.locator('.mk-step').evaluateAll((a) => a.map((s) => { const e = s.querySelector('.mk-step__says'), q = s.getBoundingClientRect(), r = e.getBoundingClientRect(); return e.innerText.replace(/\n/g, ' / ') + ` says ${r.height.toFixed(0)} in ${q.height.toFixed(0)}` })))
  await t.shot(`words-${w}`); await t.tap(t.word('echo'), 100); await t.shot(`words-echo-${w}`)
  await t.ctx.close()
}
await b.close()
