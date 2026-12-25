// Every knob of every block in hand: is its number cut, does anything in the row move when the target is taken?
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const sizes = (process.argv[2] || '320x568,375x812,320x454,568x320,667x331').split(',')
const pairs = (process.argv[3] || 'pixel').split(',')
const browser = await chromium.launch({ channel: 'chrome' })
let n = 0, bad = 0
const seen = new Set()
for (const pair of pairs) for (const size of sizes) {
  const [width, height] = size.split('x').map(Number)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  for (const open of ['route=vintage&sel=0', 'route=vintage&sel=1', 'route=vintage&sel=2', 'route=vintage&sel=3', 'route=vintage&run=verb', 'route=vintage&run=echo', 'route=vintage&run=fader', 'route=parallel&sel=2', 'route=parallel&sel=1', 'route=simple&run=add gate', 'route=simple&run=match,eq']) {
    const page = await ctx.newPage()
    page.on('pageerror', (e) => { bad++; console.log(e.message) })
    await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&${open}&pair=${pair}`)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(150)
    const out = await page.evaluate(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 30))
      const same = (a, b) => a === b || (a && b && a.split(',').every((x, i) => Math.abs(x - b.split(',')[i]) <= 1))
      const bads = [], title = document.querySelector('.mk-top__name .mk-label')?.textContent
      let count = 0
      const look = (when) => {
        const row = document.querySelector('.mk-hand')
        if (!row) return bads.push('no row')
        const R = row.getBoundingClientRect(), kids = [...row.children]
        for (const el of [row, ...row.querySelectorAll('*')]) {
          for (const t of el.childNodes) if (t.nodeType === 3 && t.data.trim()) {
            const g = document.createRange(); g.selectNodeContents(t)
            const r = g.getBoundingClientRect(), box = (el.closest('button') || el).getBoundingClientRect()
            if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.right > R.right + 0.5) bads.push(`${when}: "${t.data}" is cut by ${Math.max(box.left - r.left, r.right - box.right, r.right - R.right).toFixed(0)} px`)
          }
        }
        return kids.slice(0, 3).map((k) => k.getBoundingClientRect().left.toFixed(1)).join()
      }
      for (let turn = 0; turn < 6; turn++) {
        for (const name of [...document.querySelectorAll('.mk-dials [role=slider]')].map((k) => k.getAttribute('aria-label'))) {
          const k = document.querySelector(`.mk-dials [role=slider][aria-label="${name}"]`)
          k.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, clientX: 5, clientY: 5 }))
          window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, clientX: 5, clientY: 5 }))
          await wait()
          count++
          const label = document.querySelector('.mk-hand__value .is-dim').textContent
          if (!name.endsWith(label)) bads.push(`${name} is not in hand, ${label} is`)
          const at = look(name)
          const take = document.querySelector('.mk-hand button.mk-hand__target')
          if (take) {
            take.click(); await wait()
            const now = look(name + ' taken')
            if (!same(now, at)) bads.push(`${name}: the row moves when the target is taken, ${at} to ${now}`)
            if (!name.endsWith(document.querySelector('.mk-hand__value .is-dim').textContent)) bads.push(`${name}: another knob comes into hand`)
          }
          const note = document.querySelector('.mk-hand__note')
          if (note) { const was = look(name); note.click(); await wait(); const now = look(name + ' as a note'); if (!same(was, now)) bads.push(`${name}: the row moves with the note, ${was} to ${now}`) }
        }
        const more = [...document.querySelectorAll('.mk-open__end')].find((b) => b.textContent === 'more')
        if (!more) break
        more.click(); await wait()
      }
      return { bads, count, title }
    })
    n += out.count
    for (const b of out.bads) { const s = `${pair} ${size} ${out.title}: ${b}`; if (!seen.has(s)) { seen.add(s); bad++; console.log(s) } }
    await page.close()
  }
  await ctx.close()
}
await browser.close()
console.log(`${n} knobs in hand, ${bad} problems`)
