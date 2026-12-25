import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const sizes = (process.argv[2] || '320x568,320x454,360x640,375x553,375x812,412x915,812x375,667x375').split(',').map((s) => s.split('x').map(Number))
const way = process.argv[3] || 'path'
const states = { chain: 'place=chain', parallel: 'place=chain&route=parallel', readings: 'place=readings', daw: 'place=daw', song: 'place=song', songs: 'place=songs', add: 'place=add', new: 'place=new', look: 'place=look', none: 'place=vocal&vocal=none', wrong: 'place=vocal&vocal=wrong', there: 'place=vocal', eq: 'place=block&sel=0&run=match', comp: 'place=block', verb: 'place=block&run=verb', list: 'place=block&open=1', typing: 'place=block&type=comp ' }
const look = () => {
  const out = [], all = [...document.querySelectorAll('.mk-phone button, .mk-phone select, .mk-phone input, .mk-phone [role=slider], .mk-phone a')].filter((e) => e.getClientRects().length && !e.disabled)
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.className || e.localName).replace(/\s+/g, ' ').slice(0, 40)
  const page = document.querySelector('.mk-phone').getBoundingClientRect()
  const rects = []
  for (const e of all) {
    let q = e.getBoundingClientRect(), r = { l: q.left, t: q.top, r: q.right, b: q.bottom }
    if (q.width < 43.5 || q.height < 43.5) out.push(`small ${name(e)} ${q.width.toFixed(0)}x${q.height.toFixed(0)}`)
    // what is left of it after scrolling it into view, inside everything that clips
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); q = e.getBoundingClientRect(); r = { l: q.left, t: q.top, r: q.right, b: q.bottom }
    for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const z = p.getBoundingClientRect(); r = { l: Math.max(r.l, z.left), t: Math.max(r.t, z.top), r: Math.min(r.r, z.right), b: Math.min(r.b, z.bottom) } } }
    r = { l: Math.max(r.l, 0), t: Math.max(r.t, 0), r: Math.min(r.r, innerWidth), b: Math.min(r.b, innerHeight) }
    if ((r.r - r.l < Math.min(43.5, q.width - 1) || r.b - r.t < Math.min(43.5, q.height - 1)) && !e.closest('.mk-point')) out.push(`cut ${name(e)} ${(r.r - r.l).toFixed(0)}x${(r.b - r.t).toFixed(0)} of ${q.width.toFixed(0)}x${q.height.toFixed(0)}`)
    const at = document.elementFromPoint((r.l + r.r) / 2, (r.t + r.b) / 2)
    if (at && at !== e && !e.contains(at) && !at.contains(e)) out.push(`covered ${name(e)} by ${name(at)}`)
  }
  for (const e of document.querySelectorAll('.mk-phone *')) { if (!e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const s = getComputedStyle(e); if ((s.overflowX === 'hidden' || s.overflowX === 'clip') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth) out.push(`text cut "${e.textContent.slice(0, 40)}" ${e.clientWidth}/${e.scrollWidth}`) }
  // things in the open block that stick out of it
  const o = document.querySelector('.mk-open'); if (o) { const z = o.getBoundingClientRect(); for (const e of o.querySelectorAll('.mk-knob, .mk-hand, .mk-plot')) { const q = e.getBoundingClientRect(); if (q.bottom > z.bottom + 1.5 || q.right > z.right + 1.5) out.push(`sticks out ${name(e)} ${q.bottom.toFixed(0)}>${z.bottom.toFixed(0)}`) } }
  const plot = document.querySelector('.mk-plot')
  return { out: [...new Set(out)], plot: plot && `${Math.round(plot.getBoundingClientRect().width)}x${Math.round(plot.getBoundingClientRect().height)}`, knobs: document.querySelectorAll('.mk-knob--thumb').length, more: [...document.querySelectorAll('.mk-open__end')].map((e) => e.innerText).join(','), last: !!document.querySelector('.mk-last')?.getClientRects().length, beside: !!document.querySelector('.mk-open--lies'), page: [document.documentElement.scrollHeight, innerHeight], word: document.querySelector('.mk-top__word')?.getBoundingClientRect().top < 10 }
}
for (const [w, h] of sizes) {
  for (const [k, q] of Object.entries(states)) {
    const t = await phone(b, { q: `screen=phone&way=${way}&${q}`, w, h, motion: 'reduce' })
    await t.page.waitForTimeout(80)
    const r = await t.page.evaluate(look)
    const block = /eq|comp|verb/.test(k)
    if (r.out.length || t.errors.length || block) console.log(`${w}x${h} ${k.padEnd(8)}`, block ? `picture ${r.plot}, ${r.knobs} knobs, more: "${r.more}", last line ${r.last}, beside ${r.beside}, word ${r.word}` : '', r.out.join(' ; '), t.errors.join(' '))
    await t.ctx.close()
  }
}
await b.close()
