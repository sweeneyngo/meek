// Measures every screen of the phone: is all that can be pressed 44 px both ways and really hit there, is text cut off,
// does text overlap, does anything stick out?   node measure.mjs [way] [only-state]
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const [way = 'path', only = '', looks = '', sizes = ''] = process.argv.slice(2)
// just above and below every limit: the least there is room for, 600 high, 560 wide, 360 wide, and 1080 where the wide layouts begin
const LIMITS = '320x430,320x431,320x427,317x430,359x430,360x430,479x430,559x430,559x427,559x599,560x599,559x600,560x600,560x270,560x271,560x267,559x270,1079x270,375x599,375x600,320x599,320x600,359x640,360x640,1079x599,1079x600,1079x800'
const SIZES = sizes ? (sizes === 'limits' ? LIMITS : sizes).split(',').map((x) => x.split('x').map(Number)) : [[375, 812], [375, 635], [375, 553], [390, 664], [320, 568], [320, 454], [360, 640], [412, 915], [430, 932], [812, 375], [667, 331], [568, 320], [800, 280], [820, 1180], [1000, 700]]
const STATES = {
  none: 'place=vocal&vocal=none', busy: 'place=vocal&vocal=busy', wrong: 'place=vocal&vocal=wrong', there: 'place=vocal',
  chain: 'place=chain', 'chain-long': 'place=chain&route=serial', 'chain-split': 'place=chain&route=parallel',
  eq: 'place=block&sel=0', comp: 'place=block&sel=1', verb: 'place=block&run=verb', echo: 'place=block&run=echo', 'verb-131': 'place=block&run=bpm%20131,verb', 'echo-110': 'place=block&run=bpm%20110,echo', 'comp-high': 'place=block&run=comp,comp%20threshold%20-3', 'gate-low': 'place=block&run=add%20gate,gate%20threshold%20-70', fader: 'place=block&run=fader',
  'eq-vintage': 'place=block&route=vintage&sel=0', deess: 'place=block&route=serial&run=deess', drive: 'place=block&route=serial&run=drive', double: 'place=block&route=serial&run=double', split: 'place=block&route=parallel&run=split',
  readings: 'place=readings', daw: 'place=daw', song: 'place=song', new: 'place=new', songs: 'place=songs', look: 'place=look',
  'list-mix': 'place=chain&open=1', 'list-block': 'place=block&open=1', add: 'place=chain&do=add', typing: 'place=block&do=type', command: 'place=chain&type=comp%20',
  'answer-block': 'place=block&do=say', 'answer-mix': 'place=chain&do=say',
  matched: 'place=chain&run=match', 'matched-block': 'place=block&run=match',
}
const look = () => {
  const out = [], phone = document.querySelector('.mk-phone'), P = phone.getBoundingClientRect()
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 40)
  const clips = (el) => { // what is left of an element inside everything that cuts it off
    let r = el.getBoundingClientRect(), b = { l: r.left, t: r.top, r: r.right, b: r.bottom }
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
      const q = p.getBoundingClientRect()
      b = { l: Math.max(b.l, q.left), t: Math.max(b.t, q.top), r: Math.min(b.r, q.right), b: Math.min(b.b, q.bottom) }
    }
    return b
  }
  const shown = (el) => { const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && el.getClientRects().length > 0 }
  const covered = !!document.querySelector('.mk-behind')
  const list = document.querySelector('.mk-command__list, .mk-last.is-answer:not(.is-open)')?.getBoundingClientRect()
  const under = (el, r) => list && !el.closest('.mk-last') && r.bottom > list.top + 1 && r.top < list.bottom - 1 // the list of commands lies over it
  let n = 0, least = [999, 999]
  for (const el of phone.querySelectorAll('button, select, input, a, [role=slider]')) {
    if (!shown(el)) continue
    const inList = el.closest('.mk-pop')
    if (covered && !inList) continue
    const r = el.getBoundingClientRect()
    if (under(el, r)) continue
    n++
    least = [Math.min(least[0], r.width), Math.min(least[1], r.height)]
    if (r.width < 43.5 || r.height < 43.5) out.push(`small ${r.width.toFixed(0)}x${r.height.toFixed(0)} "${name(el)}"`)
    const c = clips(el), whole = c.r - c.l > r.width - 1 && c.b - c.t > r.height - 1
    if (whole) for (const [x, y] of [[0.5, 0.5], [0.12, 0.5], [0.88, 0.5], [0.5, 0.12], [0.5, 0.88]]) {
      const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)
      if (hit && !el.contains(hit) && !hit.contains(el)) { out.push(`under "${name(hit)}" at ${x},${y}: "${name(el)}"`); break }
    }
  }
  const solid = document.head.appendChild(document.createElement('style'))
  solid.textContent = '.mk-phone * { pointer-events: auto !important }' // so that a legend is seen here too
  const texts = [], gone = []
  const walk = document.createTreeWalker(phone, NodeFilter.SHOW_TEXT)
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const el = t.parentElement
    if (!t.data.trim() || !shown(el) || ['OPTION', 'STYLE'].includes(el.tagName)) continue
    if (covered && !el.closest('.mk-pop')) continue
    const range = document.createRange(); range.selectNodeContents(t)
    for (const r of range.getClientRects()) {
      if (r.width < 1 || under(el, r)) continue
      let cut = ''
      for (let p = el; p && p !== phone.parentElement; p = p.parentElement) {
        const s = getComputedStyle(p), q = p.getBoundingClientRect()
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const slack = 1.5
        if ((r.left < q.left - slack || r.right > q.right + slack) && !/auto|scroll/.test(s.overflowX)) cut = 'sideways by ' + p.className
        if ((r.top < q.top - 4 || r.bottom > q.bottom + 4) && !/auto|scroll/.test(s.overflowY)) cut = 'above or below by ' + p.className
        if (/auto|scroll/.test(s.overflowY) && p.scrollWidth > p.clientWidth + 1 && !/mk-path/.test(p.className)) cut = 'scrolls sideways: ' + p.className
      }
      let k = { l: r.left, t: r.top + r.height * 0.22, r: r.right, b: r.bottom - r.height * 0.22 }
      for (let p = el; p && p !== phone.parentElement; p = p.parentElement) {
        const s = getComputedStyle(p)
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const q = p.getBoundingClientRect()
        k = { l: Math.max(k.l, q.left), t: Math.max(k.t, q.top), r: Math.min(k.r, q.right), b: Math.min(k.b, q.bottom) }
      }
      if (k.r - k.l < 1 || k.b - k.t < 1) { if (cut) gone.push(t.data.trim().slice(0, 20)); continue }
      if (cut && !el.closest('.mk-command__last')) out.push(`cut ${cut}: "${t.data.trim().slice(0, 30)}"`)
      // neither cut nor on top of anything, and still over the edge of what it belongs to
      const frame = !cut && el.closest('button, .mk-plot, .mk-knob--thumb, .mk-hand, .mk-tile, .mk-song__wave, .mk-top, .mk-last')
      if (frame && !el.closest('.mk-path') && frame.getBoundingClientRect().width > 0) {
        const f = frame.getBoundingClientRect(), over = Math.max(f.left - r.left, r.right - f.right)
        if (over > 0.6) out.push(`${over.toFixed(1)} px over the edge of ${frame.className.replace(/mk-|is-\w+/g, '').trim().split(' ')[0] || frame.localName}: "${t.data.trim().slice(0, 30)}"`)
      }
      texts.push({ ...k, el, s: t.data.trim() })
      // a colored box over a text: everything painted above it at some points of its letters
      const over = new Set()
      for (const fx of t.data.trim().length > 1 ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5]) for (const fy of [0.15, 0.5, 0.85]) {
        const x = k.l + (k.r - k.l) * fx, y = k.t + (k.b - k.t) * fy
        for (const e of document.elementsFromPoint(x, y)) {
          if (e === el || e.contains(el)) break
          if (el.contains(e)) continue
          const s = getComputedStyle(e), q = e.getBoundingClientRect()
          if (/, 0\)$|transparent/.test(s.backgroundColor)) continue
          if (s.backgroundClip === 'padding-box' && (y < q.top + parseFloat(s.borderTopWidth) || y > q.bottom - parseFloat(s.borderBottomWidth) || x < q.left + parseFloat(s.borderLeftWidth) || x > q.right - parseFloat(s.borderRightWidth))) continue
          over.add(name(e))
        }
      }
      if (over.size) out.push(`"${t.data.trim().slice(0, 30)}" is covered by "${[...over].join('", "')}"`)
    }
  }
  solid.remove()
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j]
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
    if (w > 1.5 && h > 1.5) out.push(`overlap "${a.s.slice(0, 20)}" and "${b.s.slice(0, 20)}"`)
  }
  const W = document.documentElement
  if (W.scrollWidth > innerWidth + 1) out.push(`the page is ${W.scrollWidth} wide`)
  if (P.right > innerWidth + 1 || P.bottom > innerHeight + 1) out.push('the phone sticks out')
  if (phone.scrollWidth > phone.clientWidth + 1 || phone.scrollHeight > phone.clientHeight + 1) out.push(`the phone scrolls: ${phone.scrollWidth}x${phone.scrollHeight} in ${phone.clientWidth}x${phone.clientHeight}`)
  const plot = document.querySelector('.mk-open .mk-plot')?.getBoundingClientRect(), dials = document.querySelectorAll('.mk-knob--thumb')
  const path = document.querySelector('.mk-path')
  return { gone, path: path && shown(path) && path.scrollWidth - path.clientWidth, out: [...new Set(out)], n, least, plot: plot && Math.round(plot.height), knobs: dials.length, across: dials.length && getComputedStyle(document.querySelector('.mk-dials')).gridTemplateColumns.split(' ').length }
}
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
let bad = 0, seen = 0, least = [999, 999]
const pairs = looks ? looks.split(',') : ['pixel']
for (const pair of pairs)
for (const [state, q] of Object.entries(STATES)) {
  if (only && !only.split(',').includes(state)) continue
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { bad++; console.log(state, 'pageerror', e.message) })
  page.on('console', (m) => { if (m.type() === 'error') { bad++; console.log(state, 'console', m.text()) } })
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&way=${way}&pair=${pair}&${q}`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(250)
  if (/do=add/.test(q)) await page.locator('.mk-steps > .mk-button').tap()
  if (/do=type/.test(q)) await page.locator('.mk-hand__value').tap()
  if (/do=say/.test(q)) {
    await page.locator('.mk-top__name').tap(); await page.locator('.mk-pop button', { hasText: 'type a command' }).tap()
    await page.locator('.mk-last input').fill('comp foo 3'); await page.keyboard.press('Enter')
  }
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(90)
    const r = await page.evaluate(look), scrolls = (o) => /^the phone (scrolls|sticks)|^the page is/.test(o)
    if (/do=say/.test(q) && !(await page.locator('.mk-last.is-answer').isVisible())) r.out.push('the answer is gone')
    // smaller than there is room for it scrolls, and there it has to
    const small = !(width >= 320 && height >= 430) && !(width >= 560 && height >= 270), typing = /do=type|type=/.test(q)
    if (width < 320) r.out = r.out.filter((o) => !/^cut scrolls sideways: mk mk-phone /.test(o) && !(typing && scrolls(o)))
    if (small && !typing) { if (!r.out.some(scrolls)) r.out.push('too small, and it does not scroll'); else r.out = r.out.filter((o) => !scrolls(o)) }
    seen++
    least = [Math.min(least[0], r.least[0]), Math.min(least[1], r.least[1])]
    if (r.plot || r.path > 0 || r.gone.length) console.log(`  ${pair} ${state} ${width}x${height}: picture ${r.plot}, ${r.knobs} knobs, ${r.across} across${r.path > 0 ? ', the chain scrolls by ' + r.path : ''}${r.gone.length ? ', gone: ' + r.gone.join(', ') : ''}`)
    if (r.out.length) { bad += r.out.length; console.log(`${pair} ${state} ${width}x${height} (${r.n} to press)\n    ` + r.out.slice(0, 8).join('\n    ') + (r.out.length > 8 ? `\n    and ${r.out.length - 8} more` : '')) }
  }
  await page.close()
}
await browser.close()
console.log(`${seen} screens, smallest to press ${least.map((x) => x.toFixed(1)).join(' x ')}, ${bad} problems`)
