import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const states = { comp: 'place=block', verb: 'place=block&run=verb', eq: 'place=block&sel=0&run=match', chain: 'place=chain', vocal: 'place=vocal&vocal=none', song: 'place=song', add: 'place=add' }
for (const [w, h] of [[320, 280], [320, 320], [320, 360], [320, 400], [320, 454], [480, 280], [568, 280], [667, 280], [568, 320]]) {
  for (const [k, q] of Object.entries(states)) {
    const t = await phone(b, { w, h, q: `screen=phone&${q}`, motion: 'reduce' })
    const r = await t.page.evaluate(() => {
      const vis = (e) => { const q = e.getBoundingClientRect(); return q.width > 1 && q.height > 1 && getComputedStyle(e).visibility !== 'hidden' }
      const out = []
      // rows of the phone that lie over each other
      const rows = ['.mk-top', '.mk-pane2, .mk-open, .mk-long, .mk-place', '.mk-path', '.mk-strip', '.mk-last'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && vis(e))
      const parts = [...document.querySelectorAll('.mk-hand, .mk-knob--thumb, .mk-plot, .mk-path, .mk-strip, .mk-styles, .mk-bands, .mk-top')].filter(vis)
      for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
        const [a, c] = [parts[i], parts[j]]; if (a.contains(c) || c.contains(a)) continue
        const p = a.getBoundingClientRect(), q = c.getBoundingClientRect(), x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
        if (x > 3 && y > 3) out.push(`${a.className.split(' ').pop()} × ${c.className.split(' ').pop()} ${Math.round(x)}x${Math.round(y)}`)
      }
      const plot = document.querySelector('.mk-plot')?.getBoundingClientRect(), leg = document.querySelector('.mk-plot__legend, .mk-legend')?.getBoundingClientRect()
      if (plot && leg && leg.right > plot.right + 2) out.push(`legend ${Math.round(leg.right - plot.right)}px out of the picture`)
      const ph = document.querySelector('.mk-phone'); out.push(`scrolls ${ph.scrollHeight - ph.clientHeight}/${document.documentElement.scrollHeight - innerHeight}`)
      return [...new Set(out)]
    })
    if (r.length > 1 || r[0] !== 'scrolls 0/0') console.log(`${w}x${h} ${k.padEnd(6)}`, r.join(' ; '))
    if (w === 320 && h === 280) await t.shot(`least-${k}`)
    await t.ctx.close()
  }
}
await b.close()
