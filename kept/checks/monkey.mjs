// presses, drags, types and goes back at random; after each step a few things have to hold. node monkey.mjs <way> <seed> <steps> <WxH>
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const [way = 'path', seed0 = '1', steps = '200', size = '375x812', start = ''] = process.argv.slice(2), [width, height] = size.split('x').map(Number)
let s = +seed0 * 7919 + 13; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), any = (a) => a[Math.floor(rnd() * a.length)]
const LINES = ['undo', 'redo', 'comp', 'verb', 'eq', 'fader', 'rm comp', 'rm eq', 'rm verb', 'rm echo', 'add gate', 'add drive after comp', 'add eq', 'add double', 'add deess', 'vocal | gate > plate 1.8s', 'vocal | eq | fet 4:1 | opto > plate 1.8s > 1/4', 'route parallel', 'route simple', 'route vintage', 'take 1', 'take 2', 'save', 'match', 'match comp', 'eq 1 200 +3 q1.5', 'eq + bell 3.2k +2 q1.1', 'eq 1 off', 'compp ratio 3', 'comp ratio 3', 'mv comp 1', 'mv echo 1', 'split comp', 'bypass comp', 'lock verb', 'bpm 97', 'part chorus', 'nonsense', '|', 'eq 9 200', 'theme paper', 'theme signal']
const b = await chromium.launch({ channel: 'chrome' })
const ctx = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), page = await ctx.newPage(), errors = []
page.setDefaultTimeout(3000); page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)))
const open = async () => { await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&way=${way}${start && '&' + start}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250) }
await open()
const cdp = await ctx.newCDPSession(page), send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
const state = () => page.evaluate(() => {
  const q = (x) => document.querySelector(x), all = (x) => [...document.querySelectorAll(x)], seen = (e) => e && e.getClientRects().length > 0
  const title = q('.mk-top__name .mk-label, h1.mk-top__name')?.textContent, hand = q('.mk-hand__value .is-dim')?.textContent, chosen = q('.mk-knob--thumb.is-chosen')?.getAttribute('aria-label'), points = all('.mk-point').length
  const p = q('.mk-phone__page'), here = q('.mk-path [aria-current]')?.textContent
  return { filled: !!q('#root')?.children.length, title, hand, chosen, points, bands: all('.mk-open__row button').map((e) => e.textContent).filter((t) => /^\d+$/.test(t)).length, knobs: all('.mk-knob--thumb').length, here, wide: p ? p.scrollWidth - p.clientWidth : 0, sticks: p && p.scrollWidth > p.clientWidth ? all('.mk-phone__page *').filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).slice(0, 5).map((e) => { const r = e.getBoundingClientRect(); return `${e.localName}.${e.className} "${e.textContent.slice(0, 24)}" ${r.left.toFixed(0)}..${r.right.toFixed(0)}` }) : undefined, block: !!q('.mk-open'), typing: seen(q('.mk-last input')), list: !!q('.mk-pop'), n: history.state?.n ?? 0, last: q('.mk-command__last')?.textContent, wrong: !!q('.mk-command__last.is-wrong'), answer: seen(q('.mk-last')) }
})
const trail = []; let bad = 0, left = 0, copied = 0, before = {}; const seenAt = {}
const say = (what, now) => { bad++; if (bad <= 6) console.log(`BAD ${way} seed ${seed0}: ${what}\n     ${JSON.stringify(now)}\n     after: ${trail.slice(-7).join('  →  ')}`) }
for (let i = 0; i < +steps; i++) {
  const r = rnd(); let did = '', typed = false
  try {
    if (r < 0.13) { did = 'back'; await page.evaluate(() => history.back()).catch(() => {}); await page.waitForTimeout(90)
      if (!page.url().includes('prototype')) { left++; trail.push('left meek'); await open(); continue } }
    else if (r < 0.17) { did = 'forward'; await page.evaluate(() => history.forward()); await page.waitForTimeout(60) }
    else if (r < 0.33) { const line = any(LINES); did = `"${line}"`; typed = true
      if (!(await page.locator('.mk-last input').isVisible().catch(() => false))) { const last = page.locator('.mk-last .mk-command__last')
        if (await page.locator('.mk-pop').count()) { await page.touchscreen.tap(width / 2, height - 8); await page.waitForTimeout(90) }
        if (await last.isVisible().catch(() => false)) await last.tap()
        else if (await page.locator('button.mk-top__name').count()) { if (!(await page.locator('.mk-pop').count())) await page.locator('button.mk-top__name').tap(); await page.locator('.mk-pop button', { hasText: 'type a command' }).tap() } else { did += ' (no way to type here)'; typed = false } }
      if (typed) { await page.locator('.mk-last input').fill(line); await page.keyboard.press('Enter') } }
    else {
      const spots = await page.evaluate(() => [...document.querySelectorAll('.mk-phone button, .mk-phone [role=slider], .mk-phone select')].filter((e) => !e.disabled).map((e) => { const q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2; return { x, y, t: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 28), slider: e.getAttribute('role') === 'slider' || /mk-point|mk-plot__/.test(e.className), select: e.localName === 'select', on: x > 0 && y > 0 && x < innerWidth && y < innerHeight && e.contains(document.elementFromPoint(x, y)) } }).filter((x) => x.on))
      const at = any(spots.filter((x) => !x.select)); if (!at) { trail.push('nothing to press'); continue }
      if (at.slider && rnd() < 0.7) { const dx = (rnd() - 0.5) * 160, dy = (rnd() - 0.5) * 220, off = rnd() < 0.15; did = `drag ${at.t}${off ? ', taken away' : ''}`
        await send('touchStart', [[at.x, at.y]]); for (let k = 1; k <= 4; k++) { await send('touchMove', [[at.x + (dx * k) / 4, at.y + (dy * k) / 4]]); await page.waitForTimeout(16) } await send(off ? 'touchCancel' : 'touchEnd', []); await page.waitForTimeout(330) /* before that Chrome takes no tap, on an empty page either */ }
      else { did = `press ${at.t}`; await page.touchscreen.tap(at.x, at.y) }
    }
    await page.waitForTimeout(70)
  } catch (e) { const now = await state().catch(() => 0); await page.screenshot({ path: `out/monkey-${way}-${seed0}-${i}.png` }); say('could not: ' + e.message.split('\n').slice(0, 9).join(' / '), { did, i, now }) }
  trail.push(did)
  const now = await state().catch((e) => ({ gone: e.message.split('\n')[0] }))
  seenAt[now.title] = (seenAt[now.title] || 0) + 1
  const known = errors.filter((e) => /newId is not defined/.test(e)); if (known.length) { copied += known.length; errors.splice(0, errors.length, ...errors.filter((e) => !known.includes(e))) } // `copy`, broken before the branch too
  if (errors.length) say('an error: ' + errors.splice(0).join(' ; '), now)
  if (!now.filled || !now.title) say('the page is blank', now)
  if (now.wide > 0) say('something is wider than the phone', now)
  if (now.block && !now.knobs && now.points > 0) say('bands, but no knobs', now)
  if (now.block && now.bands > 0 && !now.knobs) say('no band is chosen', now)
  if (now.hand && now.chosen && !now.chosen.endsWith(now.hand)) say('another knob is in hand', now)
  if (way === 'path' && now.block && now.here && now.title && now.here.toLowerCase().replace(/^[()|>=+\s]+|錠/g, '').trim() !== now.title.toLowerCase().replace(/錠|▼/g, '').trim()) say('the title and the word below differ', now)
  if (typed && now.wrong && !now.answer && now.last !== before.last) say('refused without a word', now)
  if (now.n > 60) say('the way back grows', now)
  before = now
}
await b.close()
console.log(`${way} ${size} seed ${seed0}: ${steps} steps, ${bad} bad, left meek ${left} times, copy failed ${copied} times, places ${JSON.stringify(seenAt)}`)
