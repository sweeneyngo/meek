// every knob of every block at both ends of its range, where its number is longest: is anything cut, does anything lie over its neighbour?
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const b = await chromium.launch({ channel: 'chrome' }), sizes = (process.argv[2] || '375x812,320x568').split(','), pairs = (process.argv[3] || 'pixel').split(',')
let n = 0, bad = 0; const seen = new Set(), long = {}
for (const pair of pairs) for (const size of sizes) {
  const [width, height] = size.split('x').map(Number), ctx = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  for (const q of ['run=comp', 'run=verb', 'run=echo', 'run=fader', 'run=add gate', 'run=add deess', 'run=add drive', 'run=add double', 'route=parallel&run=split', 'route=parallel&run=comp.2', 'run=eq + bell 200 +3 q1']) {
    const page = await ctx.newPage(); page.on('pageerror', (e) => { bad++; console.log(e.message) })
    await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&place=block&${q}&pair=${pair}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150)
    const r = await page.evaluate(async () => {
      const wait = (ms = 35) => new Promise((r) => setTimeout(r, ms)), out = [], texts = []; let n = 0
      const title = document.querySelector('.mk-top__name .mk-label').textContent
      const look = (when) => {
        const boxes = [], phone = document.querySelector('.mk-phone')
        for (const el of document.querySelectorAll('.mk-dials *, .mk-hand *, .mk-plot__level, .mk-plot__time *')) for (const t of el.childNodes) if (t.nodeType === 3 && t.data.trim()) {
          const g = document.createRange(); g.selectNodeContents(t); const r = g.getBoundingClientRect(), cell = el.closest('.mk-knob--thumb, .mk-hand button, .mk-plot'), c = cell.getBoundingClientRect(), over = Math.max(c.left - r.left, r.right - c.right)
          if (over > 0.6) out.push(`${when}: "${t.data}" ${over.toFixed(1)} px over its ${cell.className.split(' ')[0].replace('mk-', '') || 'button'}`)
          if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${when}: "${t.data}" is off the screen`)
          if (el.closest('.mk-dials, .mk-hand')) boxes.push([r, t.data, cell])
        }
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const [a, s, ca] = boxes[i], [d, t, cd] = boxes[j]; if (ca === cd) continue
          const w = Math.min(a.right, d.right) - Math.max(a.left, d.left), h = Math.min(a.bottom - a.height * 0.22, d.bottom - d.height * 0.22) - Math.max(a.top + a.height * 0.22, d.top + d.height * 0.22); if (w > 0.5 && h > 0.5) out.push(`${when}: "${s}" and "${t}" overlap by ${w.toFixed(1)} px`) }
        if (phone.scrollWidth > phone.clientWidth || phone.scrollHeight > phone.clientHeight) out.push(`${when}: the page is ${phone.scrollWidth - phone.clientWidth} px wider, ${phone.scrollHeight - phone.clientHeight} higher`)
      }
      for (let turn = 0; turn < 6; turn++) {
        for (const name of [...document.querySelectorAll('.mk-dials [role=slider]')].map((k) => k.getAttribute('aria-label'))) for (const way of [1, -1]) {
          const k = document.querySelector(`.mk-dials [role=slider][aria-label="${name}"]`); if (!k) continue
          const at = (y) => ({ bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 400 - way * y })
          k.dispatchEvent(new PointerEvent('pointerdown', at(0))); for (const y of [9, 60, 180, 340, 420]) window.dispatchEvent(new PointerEvent('pointermove', at(y))); window.dispatchEvent(new PointerEvent('pointerup', at(420)))
          await wait(); n++
          const now = document.querySelector(`.mk-dials [role=slider][aria-label="${name}"]`)?.getAttribute('aria-valuetext'); texts.push(`${name} ${now}`)
          look(`${name} ${now}`)
          // the longest value beside its target: all the others stay at this end too
        }
        const more = [...document.querySelectorAll('.mk-open__end')].find((b) => b.textContent === 'more'); if (!more) break
        more.click(); await wait()
      }
      return { out: [...new Set(out)], n, title, texts }
    })
    n += r.n; for (const t of r.texts) { const v = t.split(' ').slice(-2).join(' '); long[v] = v.length }
    for (const o of r.out) { const s = `${pair} ${size} ${r.title}: ${o}`; if (!seen.has(s)) { seen.add(s); bad++; if (bad <= +(process.env.MAX || 40)) console.log(s) } }
    await page.close()
  }
  await ctx.close()
}
await b.close()
console.log(`${n} knobs at an end, ${bad} findings; longest: ${Object.entries(long).sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0]).join(', ')}`)
