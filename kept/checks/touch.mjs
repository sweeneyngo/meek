// Real touches on the phone: what a thumb does, and what it must not do.
import { createRequire } from 'node:module'
const root = '@TREE@/'
const { chromium } = createRequire(root + 'ui/package.json')('playwright')
const only = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
let bad = 0, good = 0
const is = (what, yes, more = '') => { yes ? good++ : bad++; console.log(`${yes ? 'ok  ' : 'BAD '} ${what}${more === '' ? '' : '  (' + more + ')'}`) }
async function open(q, size = { width: 375, height: 812 }) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => is('no error on the page', false, q + ': ' + e.message))
  page.on('console', (m) => m.type() === 'error' && is('no error in the console', false, m.text()))
  await page.goto(`file://${root}docs/style-guide/prototype/index.html?screen=phone&${q}`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  const cdp = await ctx.newCDPSession(page)
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id = 0]) => ({ x, y, id, radiusX: 12, radiusY: 12, force: 1 })) })
  const drag = async (from, steps, end = 'touchEnd') => {
    await send('touchStart', [from])
    await page.waitForTimeout(20)
    for (const s of steps) { await send('touchMove', [[from[0] + s[0], from[1] + s[1]]]); await page.waitForTimeout(16) }
    await send(end, [])
    await page.waitForTimeout(end === 'touchEnd' ? 350 : 120)
  }
  const line = (dx, dy, n = 12) => Array.from({ length: n }, (_, i) => [(dx * (i + 1)) / n, (dy * (i + 1)) / n])
  const mid = async (sel, dx = 0, dy = 0) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2 + dx, b.y + b.height / 2 + dy] }
  const knob = (name) => `[role=slider][aria-label$="${name}"]`
  const value = (name) => page.locator(knob(name)).getAttribute('aria-valuetext')
  const last = () => page.evaluate(() => document.querySelector('.mk-command__last')?.textContent.replace(/_$/, ''))
  const title = () => page.evaluate(() => document.querySelector('.mk-top__name .mk-label, h1.mk-label').textContent)
  const scrolled = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return [el.scrollTop, document.scrollingElement.scrollTop, scrollY] }, sel)
  return { page, cdp, send, drag, line, mid, knob, value, last, title, scrolled, close: () => ctx.close() }
}
const tests = {
  async turn() {
    const t = await open('place=block')
    const was = await t.value('threshold'), said = await t.last()
    await t.drag(await t.mid(t.knob('threshold')), t.line(0, -100))
    const now = await t.value('threshold')
    is('dragging up turns the knob up', parseFloat(now) > parseFloat(was), `${was} to ${now}`)
    is('and the last line says so', /^comp threshold /.test(await t.last()), await t.last())
    is('and nothing scrolled', (await t.scrolled('.mk-middle')).every((x) => !x))
    await t.page.locator('.mk-last > .mk-button').tap()
    is('undo beside the last line puts it back', (await t.value('threshold')) === was)
    await t.close()
  },
  async press() {
    const t = await open('place=block')
    const was = await t.value('ratio'), said = await t.last()
    await t.drag(await t.mid(t.knob('ratio')), [])
    is('a press picks the knob up', (await t.page.locator('.mk-hand__value .is-dim').textContent()) === 'ratio')
    is('and does not turn it', (await t.value('ratio')) === was && (await t.last()) === said)
    await t.drag(await t.mid(t.knob('ratio')), [[2, 3], [4, 5], [3, 6]])
    is('a thumb that wobbles 7 px turns nothing', (await t.value('ratio')) === was && (await t.last()) === said)
    await t.close()
  },
  async arc() {
    const t = await open('place=block'), u = async () => +(await t.page.locator(t.knob('mix')).getAttribute('aria-valuenow'))
    const go = async (steps) => { const a = await u(); await t.drag(await t.mid(t.knob('mix')), steps); const b = await u(); await t.page.locator('.mk-last > .mk-button').tap(); return a - b }
    const straight = await go(t.line(0, 158)), arc = await go(t.line(0, 158).map(([, y]) => [-(y * y) / 500, y]))
    is('150 px down is half the range', Math.abs(straight - 50) <= 2, straight + ' of 100')
    is('and as much when the thumb drifts sideways', Math.abs(arc - straight) <= 1, arc + ' of 100')
    const left = await go(t.line(-158, 0)), slope = await go(t.line(-158, 40))
    is('sideways works too', Math.abs(left - 50) <= 2 && Math.abs(slope - left) <= 1, `${left} and ${slope} of 100`)
    await t.close()
  },
  async two() {
    const t = await open('place=block')
    const a = await t.mid(t.knob('threshold')), b = await t.mid(t.knob('release')), was = [await t.value('threshold'), await t.value('release')]
    await t.send('touchStart', [[...a, 0]]); await t.page.waitForTimeout(20)
    await t.send('touchMove', [[a[0], a[1] - 20, 0]]); await t.page.waitForTimeout(20)
    await t.send('touchStart', [[a[0], a[1] - 20, 0], [...b, 1]]); await t.page.waitForTimeout(20)
    for (let i = 1; i < 8; i++) { await t.send('touchMove', [[a[0], a[1] - 20, 0], [b[0], b[1] - 12 * i, 1]]); await t.page.waitForTimeout(16) }
    is('a second finger turns nothing', (await t.value('release')) === was[1])
    await t.send('touchEnd', [[b[0], b[1] - 84, 1]]); await t.page.waitForTimeout(40)
    const held = await t.value('threshold')
    await t.send('touchMove', [[a[0], a[1] - 90, 0]]); await t.page.waitForTimeout(40)
    is('and the first one still has its knob', parseFloat(await t.value('threshold')) > parseFloat(held), `${held} to ${await t.value('threshold')}`)
    await t.send('touchEnd', []); await t.page.waitForTimeout(100)
    await t.drag(b, t.line(0, -60))
    is('and afterwards the next knob turns again', (await t.value('release')) !== was[1])
    await t.close()
  },
  async cancel() {
    const t = await open('place=block'), was = await t.value('threshold'), said = await t.last()
    await t.send('touchStart', [await t.mid(t.knob('threshold'))])
    const [x, y] = await t.mid(t.knob('threshold'))
    for (let i = 1; i < 8; i++) { await t.send('touchMove', [[x, y - 12 * i]]); await t.page.waitForTimeout(16) }
    const mid = await t.value('threshold')
    await t.send('touchCancel', []); await t.page.waitForTimeout(100)
    is('a call that takes the finger away puts the value back', mid !== was && (await t.value('threshold')) === was && (await t.last()) === said, `${was}, ${mid}, ${await t.value('threshold')}`)
    await t.drag([x, y], t.line(0, -60))
    is('and the knob can be turned again', (await t.value('threshold')) !== was)
    await t.close()
  },
  async scroll() {
    const t = await open('place=chain&route=serial', { width: 375, height: 553 })
    const row = await t.mid('.mk-steps > div:nth-child(4) .mk-step__open'), said = await t.last()
    await t.drag(row, t.line(0, -160))
    const [a] = await t.scrolled('.mk-steps')
    is('a swipe over the rows scrolls the chain', a > 100, a + ' px')
    is('and opens nothing', (await t.title()) === 'night-train')
    const power = await t.mid('.mk-steps > div:nth-child(6) .mk-power'), on = await t.page.locator('.mk-steps .mk-power.is-on').count()
    await t.drag(power, t.line(0, 120))
    is('a swipe that begins on a switch scrolls and switches nothing', (await t.page.locator('.mk-steps .mk-power.is-on').count()) === on && (await t.scrolled('.mk-steps'))[0] < a, (await t.scrolled('.mk-steps'))[0] + ' px')
    await t.close()
  },
  async page() {
    const t = await open('way=page&place=block'), was = await t.value('ratio')
    const [a] = await t.scrolled('.mk-middle')
    await t.drag(await t.mid(t.knob('ratio')), t.line(0, -200, 20))
    const [b] = await t.scrolled('.mk-middle')
    is('on the long page a swipe over a knob scrolls', b - a > 100, `${a} to ${b} px`)
    is('and does not turn it', (await t.value('ratio')) === was, `${was}, ${await t.value('ratio')}`)
    await t.page.evaluate(() => document.querySelector('[role=slider][aria-label$="ratio"]').scrollIntoView({ block: 'center' }))
    const [c] = await t.scrolled('.mk-middle')
    await t.drag(await t.mid(t.knob('ratio')), t.line(100, 0))
    is('and sideways turns it without scrolling', (await t.value('ratio')) !== was && (await t.scrolled('.mk-middle'))[0] === c, `${was} to ${await t.value('ratio')}`)
    await t.close()
  },
  async point() {
    const t = await open('place=block&sel=0'), at = async () => { const b = await t.page.locator('.mk-point').first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
    const a = await at()
    await t.send('touchStart', [[a[0] + 15, a[1] + 12]]); await t.page.waitForTimeout(20)
    await t.send('touchMove', [[a[0] + 15, a[1] + 1]]); await t.page.waitForTimeout(30)
    await t.send('touchMove', [[a[0] + 45, a[1] + 1]]); await t.page.waitForTimeout(30)
    const b = await at(), tip = await t.page.locator('.mk-plot__key').textContent()
    is('a point keeps its distance to the finger', Math.abs(b[0] - a[0] - 30) < 2.5, `finger 30 px, point ${(b[0] - a[0]).toFixed(1)} px`)
    is('and its numbers stand along the top', /Hz/.test(tip), tip)
    await t.send('touchEnd', []); await t.page.waitForTimeout(100)
    is('until the finger is gone', /original/.test(await t.page.locator('.mk-plot__key').textContent()))
    await t.close()
  },
  async hand() {
    const t = await open('place=block'), was = await t.value('threshold')
    await t.page.locator('.mk-hand button').nth(2).tap()
    is('+ is one step', (await t.value('threshold')) !== was, `${was} to ${await t.value('threshold')}, "${await t.last()}"`)
    const plus = await t.mid('.mk-hand button:nth-of-type(3)')
    await t.page.locator('.mk-hand__target').tap()
    await t.page.waitForTimeout(400)
    is('the target can be taken', (await t.page.locator('.mk-hand button.mk-hand__target').count()) === 0, `${await t.value('threshold')}, "${await t.last()}"`)
    is('and the same knob stays in hand, with + where it was', (await t.page.locator('.mk-hand__value .is-dim').textContent()) === 'threshold' && Math.abs((await t.mid('.mk-hand button:nth-of-type(3)'))[0] - plus[0]) < 0.5, `${await t.page.locator('.mk-hand__value .is-dim').textContent()}, + at ${(await t.mid('.mk-hand button:nth-of-type(3)')).join()}, was at ${plus.join()}`)
    await t.page.locator('.mk-hand__value').tap()
    await t.page.waitForTimeout(100)
    const typed = await t.page.evaluate(() => { const i = document.activeElement; return { is: i.localName, value: i.value, picked: i.value?.slice(i.selectionStart, i.selectionEnd), size: parseFloat(getComputedStyle(i).fontSize) } })
    is('a press on the number types it', typed.is === 'input' && /^comp threshold/.test(typed.value) && typed.size >= 16, JSON.stringify(typed))
    await t.page.keyboard.type('-20db'); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(100)
    is('and the number typed is the number set', (await t.value('threshold')) === '-20.0 dB', await t.value('threshold'))
    const no = await t.page.evaluate(() => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); return !document.querySelector('.mk-knob--thumb').dispatchEvent(e) })
    is('a long press on a knob opens no menu of the phone', no)
    await t.close()
  },
  async back() {
    const t = await open('')
    await t.page.locator('.mk-step__open').nth(1).tap()
    const block = await t.title()
    await t.page.locator('.mk-path button', { hasText: 'verb' }).tap()
    await t.page.locator('.mk-deck__song').tap()
    const song = await t.title()
    await t.page.goBack(); await t.page.waitForTimeout(150)
    const verb = await t.title()
    await t.page.goBack(); await t.page.waitForTimeout(150)
    const comp = await t.title()
    await t.page.goBack(); await t.page.waitForTimeout(150)
    is('the way back of the phone goes from pane to pane', [block, song, verb, comp, await t.title()].join() === 'comp,song,verb,comp,night-train', [block, song, verb, comp, await t.title()].join())
    await t.close()
  },
  async keyboard() {
    const t = await open('place=block')
    await t.page.evaluate(() => {
      const eye = new EventTarget()
      Object.assign(eye, { height: innerHeight, offsetTop: 0, scale: 1 })
      window.standIn = eye
      Object.defineProperty(window, 'visualViewport', { get: () => eye, configurable: true })
    })
    // a new page part has to listen to the stand-in, so the phone is drawn again
    await t.page.evaluate(() => ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Meek.Phone, { place: 'block' })))
    await t.page.waitForTimeout(300)
    await t.page.locator('.mk-hand__value').tap()
    await t.page.evaluate(() => { standIn.height = 420; standIn.offsetTop = 60; standIn.dispatchEvent(new Event('resize')) })
    await t.page.waitForTimeout(150)
    const at = await t.page.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect(), i = r('.mk-last input'), l = r('.mk-command__list')
      return { top: r('.mk-phone').top, bottom: r('.mk-phone').bottom, input: [i.top, i.bottom], list: l && [l.top, l.bottom], path: r('.mk-path').height, hand: r('.mk-hand') && [r('.mk-hand').top, r('.mk-hand').bottom], says: document.querySelector('.mk-hand')?.textContent, plot: r('.mk-plot').height }
    })
    is('and the picture and the knob in hand are still there, above that line', at.hand && at.hand[1] - at.hand[0] === 44 && at.hand[1] <= at.input[0] && at.plot >= 64 && /threshold.*-14\.0 dB/.test(at.says), JSON.stringify([at.hand, at.says, at.plot]))
    is('with a keyboard over the page, the line to type in stands right above it', at.top === 60 && at.bottom === 480 && at.input[1] <= 480 && at.input[1] > 430 && (!at.list || at.list[0] >= 60) && !at.path, JSON.stringify(at))
    await t.page.evaluate(() => { standIn.height = innerHeight; standIn.offsetTop = 0; standIn.scale = 2; standIn.dispatchEvent(new Event('scroll')) })
    await t.page.waitForTimeout(100)
    is('and zooming in leaves the page as it is', (await t.page.evaluate(() => document.querySelector('.mk-phone').getBoundingClientRect().height)) === 812)
    await t.close()
  },
  async safe() {
    const t = await open('place=block')
    await t.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } })
    await t.page.waitForTimeout(150)
    const box = (s) => t.page.locator(s).first().boundingBox()
    const top = await box('.mk-top'), last = await box('.mk-last')
    is('nothing is under the notch or the bar at the bottom', top.y === 47 && Math.round(last.y + last.height) === 812 - 34, `${top.y}, ${last.y + last.height}`)
    await t.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 47, right: 47 } })
    await t.page.setViewportSize({ width: 812, height: 375 })
    await t.page.waitForTimeout(200)
    const lying = await t.page.evaluate(() => { const r = [...document.querySelectorAll('.mk-phone button, .mk-phone [role=slider]')].filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect()); return [Math.min(...r.map((q) => q.left)), Math.max(...r.map((q) => q.right)), Math.max(...r.map((q) => q.bottom))] })
    is('nor beside the notch when it lies down', lying[0] >= 47 && lying[1] <= 812 - 47 && lying[2] <= 375 - 21, lying.join())
    await t.close()
  },
  async line() {
    const t = await open('place=block&route=vintage&sel=2')
    const was = (await t.scrolled('.mk-path')).length && (await t.page.evaluate(() => document.querySelector('.mk-path').scrollLeft)), title = await t.title()
    await t.drag(await t.mid('.mk-path [aria-current]'), t.line(-150, 0))
    const now = await t.page.evaluate(() => document.querySelector('.mk-path').scrollLeft)
    is('the line of the chain can be pushed sideways, and that opens nothing', now - was > 60 && (await t.title()) === title, `${Math.round(was)} to ${Math.round(now)} px`)
    await t.close()
  },
  async again() {
    const t = await open('place=song')
    await t.page.getByRole('button', { name: 'Close' }).tap()
    await t.page.waitForTimeout(150)
    is('a pane opened by its address closes to the chain', (await t.title()) === 'night-train')
    const comp = t.page.locator('.mk-path button', { hasText: 'comp' })
    await comp.tap(); await comp.tap(); await comp.tap()
    await t.page.goBack(); await t.page.waitForTimeout(150)
    is('pressing the same word again adds no step back', (await t.title()) === 'night-train')
    await comp.tap()
    await t.page.locator('.mk-top__name').tap()
    await t.page.locator('.mk-pop button', { hasText: /^lock$/ }).tap()
    await t.page.waitForTimeout(100)
    const locked = await t.page.locator('.mk-top__name').textContent()
    await t.page.locator('.mk-path button', { hasText: 'mix' }).tap()
    is('a locked block says so, open and in the chain', /錠/.test(locked) && /錠/.test(await t.page.locator('.mk-step').nth(1).textContent()), locked)
    await t.page.keyboard.press(']')
    is('] opens the next block', (await t.title()) === 'verb', await t.title())
    await t.close()
  },
  async whole() {
    const t = await open('place=vocal&vocal=none')
    is('before a vocal, the rest of the chain waits', (await t.page.locator('.mk-path button:disabled').count()) === 6 && (await t.page.locator('.mk-top__end').count()) === 0)
    await t.page.getByRole('button', { name: 'pick a file' }).tap()
    await t.page.waitForTimeout(300)
    is('then it says that it listens', /listening/.test(await t.page.locator('.mk-form').textContent()))
    await t.page.waitForTimeout(1500)
    is('then the chain, with a word for every block', (await t.page.locator('.mk-step').count()) === 5, (await t.page.locator('.mk-step__says').allTextContents()).join(', '))
    await t.page.locator('.mk-top__end .mk-button').tap()
    await t.page.waitForTimeout(1500)
    is('match gets there', parseInt(await t.page.locator('.mk-meter__number').textContent()) >= 90, (await t.page.locator('.mk-meter__number').textContent()) + ': ' + (await t.page.locator('.mk-step__says').allTextContents()).join(', '))
    await t.page.locator('.mk-path button', { hasText: 'verb' }).tap()
    is('one press opens another block', (await t.title()) === 'verb')
    await t.page.locator('.mk-deck__song').tap()
    is('one press opens the song', (await t.title()) === 'song')
    await t.page.getByRole('button', { name: 'Close' }).tap()
    is('and its cross goes back to the block', (await t.title()) === 'verb')
    await t.close()
  },
  // from here on: trying to break it
  async rotate() {
    const t = await open('place=block'), was = await t.value('threshold')
    const from = await t.mid(t.knob('threshold'))
    await t.send('touchStart', [from]); await t.page.waitForTimeout(20)
    for (let i = 1; i < 5; i++) { await t.send('touchMove', [[from[0], from[1] - 12 * i]]); await t.page.waitForTimeout(16) }
    await t.page.setViewportSize({ width: 812, height: 375 }); await t.page.waitForTimeout(150)
    await t.send('touchMove', [[from[0], 200]]); await t.send('touchEnd', []); await t.page.waitForTimeout(150)
    is('turning the phone with a knob in hand does no harm', (await t.page.locator('.mk-knob--thumb').count()) === 8 && !Number.isNaN(parseFloat(await t.value('threshold'))), `${was} to ${await t.value('threshold')}`)
    const release = await t.value('release')
    await t.drag(await t.mid(t.knob('release')), t.line(60, 0))
    is('and the next knob turns', (await t.value('release')) !== release)
    await t.page.setViewportSize({ width: 320, height: 568 }); await t.page.waitForTimeout(150)
    await t.page.getByRole('button', { name: 'more', exact: true }).tap()
    is('two knobs are behind more on a small one', (await t.page.locator('.mk-knob--thumb').count()) === 2, String(await t.page.locator('.mk-knob--thumb').count()))
    await t.page.setViewportSize({ width: 412, height: 915 }); await t.page.waitForTimeout(150)
    is('and all eight are back on a large one', (await t.page.locator('.mk-knob--thumb').count()) === 8 && (await t.page.getByRole('button', { name: 'back', exact: true }).count()) === 0)
    await t.page.locator('.mk-top__name').tap()
    await t.page.setViewportSize({ width: 812, height: 320 }); await t.page.waitForTimeout(150)
    const pop = await t.page.evaluate(() => { const p = document.querySelector('.mk-pop'), r = p.getBoundingClientRect(); return [r.top, r.bottom, innerHeight, p.scrollHeight - p.clientHeight] })
    is('an open list fits after turning the phone', pop[1] <= pop[2] + 1, JSON.stringify(pop))
    await t.close()
  },
  async names() {
    const t = await open('place=chain', { width: 320, height: 568 })
    const at = await t.page.evaluate(() => {
      document.querySelector('.mk-top__name .mk-label').textContent = 'a song with a name that is far too long for any phone at all'
      const r = (s) => document.querySelector(s).getBoundingClientRect(), n = r('.mk-top__name'), e = r('.mk-top__end')
      return { name: [n.left, n.right], end: [e.left, e.right], arrow: document.querySelector('.mk-top__name [aria-hidden]').getBoundingClientRect().right, wide: innerWidth, page: document.querySelector('.mk-phone').scrollWidth }
    })
    is('a long name pushes nothing out', at.name[1] <= at.end[0] + 1 && at.end[1] <= at.wide && at.arrow <= at.end[0] && at.page <= at.wide, JSON.stringify(at))
    await t.close()
  },
  async blocks() {
    const t = await open('place=block')
    const words = () => t.page.locator('.mk-path button').allTextContents()
    const pick = async (item) => { await t.page.locator('.mk-top__name').tap(); await t.page.locator('.mk-pop button', { hasText: item }).tap(); await t.page.waitForTimeout(120) }
    await pick(/^\+ after$/)
    await t.page.locator('.mk-menu button', { hasText: 'deess' }).tap(); await t.page.waitForTimeout(120)
    is('a block goes in after the open one, and opens', (await t.title()) === 'deess' && /comp.*deess.*verb/.test((await words()).join(' ')), (await words()).join(' '))
    await pick(/^remove$/)
    is('and out again', !/deess/.test((await words()).join(' ')) && (await t.title()) !== 'deess', `${await t.title()}: ${(await words()).join(' ')}`)
    await t.page.locator('.mk-last > .mk-button').tap(); await t.page.waitForTimeout(80)
    is('and back with undo', /deess/.test((await words()).join(' ')))
    for (let i = 0; i < 3; i++) { await t.page.locator('.mk-path button').nth(1).tap(); await t.page.waitForTimeout(60); await pick(/^remove$/) }
    is('without any block before the sends, there is still a chain', (await words())[0] === 'vocal' && (await words()).at(-1).endsWith('mix'), (await words()).join(' ') + ', open: ' + (await t.title()))
    await t.close()
  },
  async many() {
    const t = await open('place=chain', { width: 320, height: 568 })
    const type = async (line) => {
      await t.page.locator('.mk-top__name').tap(); await t.page.locator('.mk-pop button', { hasText: 'type a command' }).tap()
      await t.page.locator('.mk-last input').fill(line); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(150)
      if (await t.page.locator('.mk-last button', { hasText: 'close' }).count()) await t.page.locator('.mk-last button', { hasText: 'close' }).tap()
    }
    await type('vocal | eq | comp | eq | comp | eq | comp | eq | comp | eq | comp | deess > verb > echo')
    const n = await t.page.locator('.mk-step').count()
    is('a chain of fourteen can be reached to its end', n === 14, `${n} rows`)
    await t.page.locator('.mk-path button').nth(6).scrollIntoViewIfNeeded(); await t.page.locator('.mk-path button').nth(6).tap(); await t.page.waitForTimeout(150)
    const seen = await t.page.evaluate(() => { const r = document.querySelector('.mk-path [aria-current]').getBoundingClientRect(); return [r.left, r.right, innerWidth, document.querySelector('.mk-phone').scrollWidth] })
    is('and the word you are at is in view', seen[0] >= 0 && seen[1] <= seen[2] && seen[3] <= seen[2], JSON.stringify(seen) + ' ' + (await t.title()))
    await type('comp.1 threshold banana')
    is('nonsense changes nothing and says so', (await t.page.locator('.mk-top').count()) === 1, await t.last())
    await t.close()
  },
  async leave() {
    const t = await open('place=vocal&vocal=none')
    await t.page.getByRole('button', { name: 'pick a file' }).tap(); await t.page.waitForTimeout(200)
    await t.page.locator('.mk-top__name').tap(); await t.page.locator('.mk-pop button', { hasText: 'songs' }).tap()
    await t.page.waitForTimeout(1700)
    is('meek goes on listening while you look at your songs, and leaves you there', (await t.title()) === 'songs' && (await t.page.locator('.mk-path button:disabled').count()) === 0, await t.title())
    await t.page.getByRole('button', { name: 'new song' }).tap()
    is('a new song opens from there', (await t.title()) === 'new song')
    await t.page.getByRole('button', { name: 'listen to it' }).tap(); await t.page.waitForTimeout(100)
    is('and then it waits for your vocal', (await t.title()) === 'vocal' && (await t.page.locator('.mk-path button:disabled').count()) === 6, await t.last())
    for (let i = 0; i < 6; i++) { await t.page.evaluate(() => history.state?.n && history.back()); await t.page.waitForTimeout(80) }
    is('going all the way back ends where it began', (await t.title()) === 'vocal')
    await t.close()
    const u = await open('place=vocal&vocal=none')
    await u.page.getByRole('button', { name: 'pick a file' }).tap(); await u.page.waitForTimeout(200)
    await u.page.locator('.mk-top__name').tap(); await u.page.waitForTimeout(1700)
    is('with a list open, the end of listening leaves you there too', (await u.page.locator('.mk-pop').count()) === 1 && (await u.title()) === 'vocal' && (await u.page.locator('.mk-path button:disabled').count()) === 0, await u.title())
    await u.page.touchscreen.tap(187, 790); await wait(u); is('and the list closes as ever', (await u.page.locator('.mk-pop').count()) === 0 && (await u.title()) === 'vocal')
    await u.close()
  },
}
/* ---------- what the review found ---------- */
const KINDS = ['eq', 'gate', 'comp', 'deess', 'drive', 'double', 'split', 'verb', 'echo']
const wait = (t, ms = 90) => t.page.waitForTimeout(ms)
/** What is on the screen: the open block, or `mix`, or the title of what lies over the rest. `blank` when nothing is. */
const shown = (t) => t.page.evaluate(() => {
  const root = document.getElementById('root'), text = (s) => root?.querySelector(s)?.textContent
  if (!root?.childElementCount || !root.querySelector('.mk-phone')) return 'blank'
  if (root.querySelector('.mk-open')) return text('.mk-step.is-chosen .mk-step__name') || text('.mk-top__name .mk-label')
  return root.querySelector('.mk-steps') ? 'mix' : text('.mk-top__name .mk-label, h1.mk-label')
})
const list = async (t, item) => { await t.page.locator('.mk-top__name').tap(); await wait(t, 40); await t.page.locator('.mk-pop button', { hasText: item }).first().tap(); await wait(t) }
const command = async (t, line) => { await list(t, 'type a command'); await t.page.locator('.mk-last input').fill(line); await t.page.keyboard.press('Enter'); await wait(t, 120) }
const goBack = async (t) => { await t.page.goBack(); await wait(t, 130) }
const add = async (t, kind) => {
  await t.page.locator('.mk-steps > .mk-button').scrollIntoViewIfNeeded(); await t.page.locator('.mk-steps > .mk-button').tap(); await wait(t)
  await t.page.locator('.mk-middle > .mk-menu button').filter({ hasText: new RegExp('^' + kind) }).first().tap(); await wait(t, 120)
}
const openRow = async (t, name) => { const row = t.page.locator('.mk-step__open', { has: t.page.locator('.mk-step__name', { hasText: new RegExp('^' + name.replace('.', '\\.') + '$') }) }).first(); await row.scrollIntoViewIfNeeded(); await row.tap(); await wait(t) }
/** One way with one kind of block: every command that can take the open one away, then the way back. */
async function gone(way, kind) {
  const t = await open(`way=${way}&place=chain`), said = [], is_ = (what, want, got) => said.push([what, want instanceof RegExp ? want.test(got) : want === got, got])
  const mine = new RegExp('^' + kind)
  try {
    await add(t, kind); const name = await shown(t)
    is_('added', mine, name)
    await command(t, 'undo'); is_('undo', 'mix', await shown(t))
    await command(t, 'redo'); is_('redo', 'mix', await shown(t))
    await openRow(t, name); is_('opened again', name, await shown(t))
    if (way !== 'page') await list(t, /^remove$/); else await command(t, 'rm ' + name)
    is_('remove', 'mix', await shown(t))
    await command(t, 'undo'); is_('undo of remove', 'mix', await shown(t))
    await openRow(t, name); await command(t, 'redo'); is_('redo with it open', 'mix', await shown(t))
    await command(t, 'undo'); await openRow(t, name)
    await command(t, `vocal | ${kind === 'gate' ? 'drive' : 'gate'} > plate 1.8s`); is_('another chain typed', 'mix', await shown(t))
    await command(t, 'undo'); is_('undo of that', 'mix', await shown(t))
    await openRow(t, name); await command(t, 'take 1'); is_('a take without it', 'mix', await shown(t))
    await command(t, 'undo'); await openRow(t, name); await command(t, 'route vintage'); is_('another route', 'mix', await shown(t))
    const seen = []
    for (let i = 0; i < 8; i++) { if (!(await t.page.evaluate(() => history.state?.n))) break; await t.page.evaluate(() => history.back()); await wait(t, 130); seen.push(await shown(t)) }
    is_('no way back leads to nothing', true, !seen.includes('blank'))
  } catch (e) { said.push(['ran to its end', false, e.message.split('\n')[0]]) }
  const wrong = said.filter((x) => !x[1])
  is(`${way}, ${kind} open: undo, redo, remove, a typed chain, a take and a route show the mix`, !wrong.length, wrong.length ? JSON.stringify(wrong) : said.length + ' steps')
  await t.close()
}
Object.assign(tests, {
  async gonePath() { for (const k of KINDS) await gone('path', k) },
  async goneWords() { for (const k of KINDS) await gone('words', k) },
  async gonePage() { for (const k of KINDS) await gone('page', k) },
  async goneFader() {
    for (const way of ['path', 'words', 'page']) {
      const t = await open(`way=${way}&place=chain`)
      await command(t, 'take 1'); await openRow(t, 'fader')
      const a = await shown(t); await command(t, 'undo')
      is(`${way}: the fader of another take is another fader`, a === 'fader' && (await shown(t)) === 'mix', `${a}, ${await shown(t)}`)
      await t.close()
    }
  },
  async skip() {
    const t = await open('')
    await add(t, 'gate')
    await t.page.locator('.mk-path button', { hasText: 'comp' }).tap(); await wait(t)
    await t.page.locator('.mk-path button', { hasText: 'gate' }).tap(); await wait(t)
    await t.page.locator('.mk-path button', { hasText: 'verb' }).tap(); await wait(t)
    await command(t, 'rm gate')
    const seen = [await shown(t)]
    for (let i = 0; i < 2; i++) { await goBack(t); seen.push(await shown(t)) }
    is('the way back skips a block that was removed, also when it was there twice', seen.join() === 'verb,comp,mix', seen.join())
    await t.close()
  },
  async lists() {
    let t = await open('')
    await t.page.locator('.mk-top__name').tap(); await wait(t)
    const had = await t.page.locator('.mk-pop').count(); await goBack(t)
    is('at the first place, back closes the list and stays', had === 1 && (await shown(t)) === 'mix' && !(await t.page.locator('.mk-pop').count()))
    await list(t, 'type a command'); const typing = await t.page.locator('.mk-last input').count(); await goBack(t)
    is('and the line you type in', typing === 1 && (await shown(t)) === 'mix' && !(await t.page.locator('.mk-last input').count()))
    is('and nothing is left to go back to', !(await t.page.evaluate(() => history.state?.n)))
    await t.page.evaluate(() => history.forward()); await wait(t, 200)
    is('forward to a list that is closed changes nothing', (await shown(t)) === 'mix' && !(await t.page.locator('.mk-pop').count()) && !(await t.page.evaluate(() => history.state?.n)))
    await t.page.locator('.mk-path button', { hasText: 'comp' }).tap(); await wait(t)
    await t.page.locator('.mk-path button', { hasText: 'verb' }).tap(); await wait(t)
    const depth = async () => t.page.evaluate(() => history.state?.n ?? 0), at = await depth(), closed = []
    for (const [how, shut] of Object.entries({
      'the title again': async () => t.drag(await t.mid('.mk-top__name'), []),
      'a press beside it': () => t.page.locator('.mk-behind').tap({ position: { x: 100, y: 700 } }),
      Escape: () => t.page.keyboard.press('Escape'),
      'picking something': () => t.page.locator('.mk-pop button', { hasText: /^lock$/ }).tap(),
      'the way back': () => goBack(t),
    })) { await t.page.locator('.mk-top__name').tap(); await wait(t); await shut(); await wait(t, 160); closed.push([how, await t.page.locator('.mk-pop').count(), await depth(), await shown(t)]) }
    is('however a list is closed, no step stays behind', at === 2 && closed.every(([, n, d, s]) => !n && d === 2 && s === 'verb'), JSON.stringify(closed))
    for (const how of ['Escape', 'close', 'Enter', 'back']) {
      await list(t, 'type a command')
      if (how === 'Enter') { await t.page.locator('.mk-last input').fill('lock verb'); await t.page.keyboard.press('Enter') } else if (how === 'close') await t.page.locator('.mk-last button', { hasText: 'close' }).tap(); else if (how === 'back') await t.page.goBack(); else await t.page.keyboard.press('Escape')
      await wait(t, 160)
      is(`nor after typing, closed with ${how}`, (await depth()) === 2 && (await shown(t)) === 'verb' && !(await t.page.locator('.mk-last input').count()), `${await depth()}, ${await shown(t)}`)
    }
    await t.page.evaluate(() => history.forward()); await wait(t, 200); await goBack(t)
    is('one press back is then one place back', (await shown(t)) === 'comp', await shown(t))
    await goBack(t); await t.page.evaluate(() => history.forward()); await wait(t, 160)
    is('forward goes on again', (await shown(t)) === 'comp', await shown(t))
    await t.page.reload(); await t.page.evaluate(() => document.fonts.ready); await wait(t, 500)
    is('loaded again in the middle, it starts at the first place', (await shown(t)) === 'mix' && (await depth()) === 0, `${await shown(t)}, ${await depth()}`)
    await t.page.locator('.mk-path button', { hasText: 'verb' }).tap(); await wait(t); await goBack(t)
    is('and back still works', (await shown(t)) === 'mix', await shown(t))
    await t.close()
    t = await open('')
    await add(t, 'gate'); await goBack(t)
    is('back after adding a block goes to where it was added from', (await shown(t)) === 'mix', await shown(t))
    await openRow(t, 'comp'); await list(t, /^\+ before$/); await t.page.locator('.mk-middle > .mk-menu button', { hasText: /^deess/ }).first().tap(); await wait(t, 120)
    const words = (await t.page.locator('.mk-path button').allTextContents()).join(' '), was = await shown(t); await goBack(t)
    is('also from beside a block', was === 'deess' && (await shown(t)) === 'comp' && /deess.*comp/.test(words), `${was}, ${await shown(t)}: ${words}`)
    await t.close()
  },
  async bands() {
    const t = await open('place=block&sel=0&band=1&run=match'), kn = async () => (await Promise.all(['frequency', 'gain', 'q'].map((k) => t.value(k)))).join(', ')
    const line = () => t.page.evaluate(() => { const i = document.querySelector('.mk-last input'); return [i.value, i.value.slice(i.selectionStart, i.selectionEnd)] })
    for (const [name, typed, want] of [['gain', '-3', /, -3\.0 dB, /], ['frequency', '500', /^500 Hz, -3\.0 dB, /], ['q', '2', /^500 Hz, -3\.0 dB, 2\.00$/], ['frequency', '3.2k', /^3\.20 kHz, -3\.0 dB, 2\.00$/], ['gain', '+4.5db', /^3\.20 kHz, \+4\.5 dB, 2\.00$/]]) {
      await t.drag(await t.mid(t.knob(name)), []); const own = await t.value(name)
      await t.page.locator('.mk-hand__value').tap(); await wait(t)
      const [whole, picked] = await line(), n = parseFloat(picked) * (picked.endsWith('k') ? 1000 : 1), is0 = parseFloat(own) * (/kHz/.test(own) ? 1000 : 1)
      await t.page.keyboard.type(typed); await t.page.keyboard.press('Enter'); await wait(t, 120)
      is(`the ${name} of a band: pressed, selected, typed and set`, Math.abs(n - is0) <= Math.abs(is0) * 0.005 + 0.051 && want.test(await kn()), `"${whole}", "${picked}" for ${own}, then ${await kn()}`)
    }
    const all = await kn()
    for (const no of ['eq 2 foo', 'eq 2 5.41k +7.3 -3', 'eq 2 500 q', 'eq 2 500 +3 q1 +2', 'eq 2 off', 'eq 2 dynamic', 'eq 2 highshelf', 'eq 2 +3 500', 'eq 1 200 +3 q1.5']) {
      await command(t, no)
      const last = await t.last(), wrong = await t.page.evaluate(() => document.querySelector('.mk-last .is-you, .mk-last .is-wrong') !== null || getComputedStyle(document.querySelector('.mk-command__last')).color)
      is(`"${no}" is refused with what works`, (await kn()) === all && /^eq [12] [\d.]+k? ([+-][\d.]+ )?q[\d.]+$/.test(last), `${last}, ${wrong}`)
    }
    for (const [yes, want] of [['eq 2 1k', /^1\.00 kHz, \+4\.5 dB, 2\.00$/], ['eq 2 1200hz -2db', /^1\.20 kHz, -2\.0 dB, 2\.00$/], ['eq 2 800 q0.7', /^800 Hz, -2\.0 dB, 0\.70$/], ['eq 2 99k +99 q99', /^20\.0 kHz, \+18\.0 dB, 12\.00$/]]) { await command(t, yes); is(`"${yes}" is taken`, want.test(await kn()), await kn()) }
    await t.close()
  },
  async lastBand() {
    for (const [width, height] of [[375, 812], [320, 430], [812, 375]]) {
      const t = await open('place=block&sel=0&run=match', { width, height }), words = () => t.page.locator('.mk-words[aria-label="Bands"] button').allTextContents()
      const n = (await words()).length
      for (let i = n; i > 0; i--) {
        await t.page.locator('.mk-words[aria-label="Bands"] button').last().tap(); await wait(t, 50)
        const drop = t.page.locator('.mk-open__row button', { hasText: 'remove' }); await drop.scrollIntoViewIfNeeded(); await drop.tap(); await wait(t, 80)
        const [left, chosen, knobs, hand] = [(await words()).length, await t.page.locator('.mk-words[aria-label="Bands"] .is-chosen, .mk-words[aria-label="Bands"] [aria-pressed=true]').count(), await t.page.locator('.mk-knob--thumb').count(), await t.page.locator('.mk-hand').count()]
        if (left !== i - 1 || (left && (chosen !== 1 || !knobs || !hand))) is(`${width}x${height}: after removing band ${i} the one before it is chosen`, false, [left, chosen, knobs, hand].join())
      }
      is(`${width}x${height}: ${n} bands removed, always with one chosen, and none is left`, (await words()).length === 0 && (await shown(t)) === 'eq', await shown(t))
      await t.page.locator('.mk-open__row button', { hasText: '+ band' }).tap(); await wait(t)
      is('and a new one can be added', (await words()).length === 1 && (await t.page.locator('.mk-knob--thumb').count()) > 0)
      await t.close()
    }
  },
  ...Object.fromEntries([[320, 568], [320, 454], [320, 430], [375, 812], [568, 320]].map(([width, height]) => [`flags${width}x${height}`, async () => {
      for (const kind of ['comp', 'gate', 'verb', 'echo', 'deess', 'double']) {
        const t = await open('place=chain', { width, height })
        if (['comp', 'verb', 'echo'].includes(kind)) await openRow(t, kind); else await add(t, kind)
        const more = t.page.locator('.mk-open__end', { hasText: 'more' }); let pages = 0
        while (await more.count() && pages < 4) { await more.tap(); await wait(t, 60); pages++ }
        const flags = await t.page.locator('.mk-plot__level, .mk-plot__time').count(), said = []
        for (let i = 0; i < flags; i++) {
          const flag = t.page.locator('.mk-plot__level, .mk-plot__time').nth(i), b = await flag.boundingBox(), up = await flag.evaluate((el) => el.classList.contains('mk-plot__level'))
          const x = b.x + b.width / 2, y = b.y + b.height / 2, name = await flag.getAttribute('aria-label')
          await t.send('touchStart', [[x, y]]); await wait(t, 20)
          for (let k = 1; k <= 6; k++) { await t.send('touchMove', [[x + (up ? 0 : 5 * k), y + (up ? 4 * k : 0)]]); await wait(t, 16) }
          const hand = await t.page.locator('.mk-hand__value').textContent(), tip = await t.page.locator('.mk-plot__key').textContent(), text = await flag.textContent()
          await t.send('touchEnd', []); await wait(t)
          const after = await t.page.locator('.mk-hand__value').textContent(), last = await t.last(), n = (s) => (s.match(/-?[\d.]+(?!.*[\d.])/) || [])[0]
          said.push({ name, flag: text, hand, tip, after, last })
          if (!(after === hand && tip.replace(/\s+/g, '').includes(hand.replace(/\s+/g, '').slice(-5)))) is(`${width}x${height} ${kind}: the flag has its own knob in hand`, false, JSON.stringify(said.at(-1)))
        }
        is(`${width}x${height} ${kind}: ${flags} flags, ${pages} times more`, !flags || said.every((s) => s.last.includes(s.hand.match(/^[a-z- ]+?(?=-?[\d.]| |$)/)?.[0].trim().replace(/ /g, '-'))), said.map((s) => `${s.hand} | ${s.last}`).join(' ; '))
        await t.close()
      }
  }])),
  ...Object.fromEntries([[375, 812], [375, 600], [375, 599], [375, 553], [320, 568], [320, 430], [812, 375], [560, 270], [559, 599], [560, 599]].map(([width, height]) => [`answer${width}x${height}`, async () => {
      for (const place of ['block', 'chain']) {
        const t = await open(`place=${place}`, { width, height }), said = []
        for (const [line, want, wrong] of [['compp ratio 3', /no block called/, true], ['comp foo 3', /^comp: style, .*key-filter$/, true], ['theme foo', /^theme: signal, .*lcd$/, true], ['comp ratio 3', /^comp ratio 3$/, false]]) {
          await command(t, line)
          const r = await t.page.evaluate(() => {
            const el = document.querySelector('.mk-last'), text = el.querySelector('.mk-command__last'), a = text.getBoundingClientRect(), you = getComputedStyle(document.querySelector('.mk-phone')).getPropertyValue('--you')
            const at = (x, y) => el.contains(document.elementFromPoint(x, y)), probe = document.createElement('i'); probe.style.color = 'var(--you)'; el.append(probe)
            const red = getComputedStyle(probe).color === getComputedStyle(text).color; probe.remove()
            return { seen: a.width > 0 && [0.1, 0.5, 0.9].every((k) => at(a.left + 20, a.top + a.height * k)) && a.bottom <= innerHeight && a.top >= 0, cut: text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 1, red, text: text.textContent.replace(/_$/, '') }
          })
          said.push([line, r.seen && !r.cut && r.red === wrong && want.test(r.text), r])
        }
        const ok = said.every((x) => x[1])
        await t.page.locator('.mk-last > .mk-button').tap(); await wait(t)
        const undone = (await t.last()) === 'undo'
        await command(t, 'compp ratio 3'); await t.page.locator('.mk-deck > .mk-button').tap(); await wait(t)
        const plays = (await t.page.locator('.mk-deck > .mk-button').textContent()) !== 'play', quiet = await t.page.evaluate(() => { const l = document.querySelector('.mk-last'); return getComputedStyle(l).display === 'none' || l.getBoundingClientRect().height <= 46 })
        is(`${width}x${height} ${place}: every answer is seen, whole and in its color; undo beside it works; play works at once, and it goes`, ok && undone && plays && quiet && (height >= 600) === (await t.page.locator('.mk-last').isVisible()), ok && undone && plays && quiet ? '' : JSON.stringify([said.filter((x) => !x[1]), undone, plays, quiet]))
        await t.close()
      }
  }])),
  async named() {
    const t = await open('')
    await command(t, 'verb'); const a = await shown(t)
    await command(t, 'comp'); const b = await shown(t)
    await goBack(t)
    is('a block you name opens, and back goes on as ever', a === 'verb' && b === 'comp' && (await shown(t)) === 'verb', `${a}, ${b}, ${await shown(t)}`)
    await t.close()
    for (const way of ['path', 'words', 'page']) for (const line of ['comp', 'plate', 'eq', 'fader']) {
      const u = await open('way=' + way); await command(u, line); const c = await shown(u); await goBack(u)
      is(`${way}: "${line}" opens from the mix, also when it was the one open last`, c === (line === 'plate' ? 'verb' : line) && (await shown(u)) === 'mix', c)
      await u.close()
    }
    const u = await open('')
    await u.page.locator('.mk-top__name').tap(); await u.page.locator('.mk-pop button', { hasText: 'type a command' }).tap(); await wait(u)
    await u.page.locator('.mk-last input').fill('com'); await wait(u); await u.page.locator('.mk-command__list button', { hasText: /^comp/ }).first().tap(); await wait(u, 150)
    is('so does its name in the list over the line', (await shown(u)) === 'comp', await shown(u))
    await u.page.locator('.mk-phone').focus(); await u.page.keyboard.press(']'); await wait(u); const next = await shown(u); await u.page.keyboard.press('['); await wait(u)
    is('] and [ open the one beside it', next === 'verb' && (await shown(u)) === 'comp', `${next}, ${await shown(u)}`)
    await u.close()
    const w = await open('place=vocal&vocal=none'); await w.page.keyboard.press(']'); await wait(w); await command(w, 'comp')
    is('before there is a vocal, neither opens one', (await shown(w)) === 'vocal', await shown(w))
    await w.close()
  },
  async lift() {
    const t = await open('place=song'), lifts = () => t.page.locator('.mk-lift').evaluateAll((all) => all.map((l) => l.textContent + '@' + Math.round(l.getBoundingClientRect().top)))
    const was = (await lifts()).join(), said = await t.last(), n = await t.page.locator('.mk-lift').count()
    for (let i = 0; i < n; i++) {
      const [x, y] = await t.mid(`.mk-lift >> nth=${i}`)
      await t.send('touchStart', [[x, y]]); await wait(t, 20)
      for (let k = 1; k < 6; k++) { await t.send('touchMove', [[x, y - 8 * k]]); await wait(t, 16) }
      const mid = (await lifts()).join(); await t.send('touchCancel', []); await wait(t)
      is(`lift ${i + 1}: taken away, its level comes back`, mid !== was && (await lifts()).join() === was && (await t.last()) === said, (await lifts()).join())
    }
    const [x, y] = await t.mid('.mk-lift >> nth=0'); await t.drag([x, y], t.line(0, -40))
    is('and let go, it stays', (await lifts()).join() !== was && (await t.last()) !== said, await t.last())
    await t.page.locator('.mk-last > .mk-button').tap(); await wait(t)
    is('and undo takes that back', (await lifts()).join() === was, (await lifts()).join())
    await t.close()
  },
  async steps() {
    const t = await open('place=chain'), bad = []; let n = 0
    const blocks = ['eq', 'comp', 'verb', 'echo', 'fader', 'gate', 'deess', 'drive', 'double', 'split']
    for (const kind of blocks) {
      await t.page.locator('.mk-path button', { hasText: 'mix' }).tap(); await wait(t)
      if (blocks.indexOf(kind) < 5) await openRow(t, kind); else await add(t, kind)
      if (kind === 'eq') { await t.page.locator('.mk-open__row button', { hasText: '+ band' }).tap(); await wait(t) }
      const names = await t.page.locator('.mk-knob--thumb').evaluateAll((k) => k.map((x) => x.getAttribute('aria-label')))
      for (const name of names) {
        const knob = t.page.locator(`.mk-knob--thumb[aria-label="${name}"]`); await knob.tap(); await wait(t, 30)
        const val = () => knob.getAttribute('aria-valuetext'), a = await val(), b0 = await t.page.locator('.mk-hand button').first(), b1 = t.page.locator('.mk-hand button').nth(2)
        await b1.tap(); await wait(t, 30); const up = await val(); await b0.tap(); await wait(t, 30); if (up === a) { /* at its end */ } const down = await val(); if (up === a) { await b1.tap(); await wait(t, 30) }
        n++
        if (up === a && down === a) bad.push([kind, name, a])
        if (/voices/.test(name) && !(+up === +a + 1 || (up === a && +down === +a - 1))) bad.push([kind, name, a, up, down])
      }
    }
    is(`+ or - moves every one of ${n} knobs, and voices by one`, !bad.length, JSON.stringify(bad))
    await t.close()
  },
  async ends() {
    const t = await open('place=chain'); await add(t, 'double')
    await t.drag(await t.mid(t.knob('voices')), t.line(0, -300, 20))
    const top = await t.value('voices'), said = await t.last(), plus = t.page.locator('.mk-hand button').nth(2)
    for (let i = 0; i < 4; i++) { await plus.tap(); await wait(t, 40) }
    is('at the end of its range + does nothing', (await t.value('voices')) === top && (await t.last()) === said, `${top}, ${await t.last()}`)
    await t.page.locator('.mk-last > .mk-button').tap(); await wait(t)
    is('and leaves no step to undo', (await t.value('voices')) !== top, `${top} to ${await t.value('voices')}`)
    await t.close()
  },
  async second() {
    const t = await open('place=block'), hand = () => t.page.locator('.mk-hand__value .is-dim').textContent()
    const a = await t.mid(t.knob('ratio')), b = await t.mid(t.knob('release')), f = await t.mid('.mk-plot__level'), was = [await t.value('release'), await t.value('threshold')]
    for (const [what, to] of [['knob', b], ['flag', f]]) {
      await t.send('touchStart', [[...a, 0]]); await wait(t, 20); await t.send('touchMove', [[a[0], a[1] - 30, 0]]); await wait(t, 20)
      await t.send('touchStart', [[a[0], a[1] - 30, 0], [...to, 1]]); await wait(t, 20)
      for (let i = 1; i < 6; i++) { await t.send('touchMove', [[a[0], a[1] - 30, 0], [to[0], to[1] + 8 * i, 1]]); await wait(t, 16) }
      const mid = await hand(), tip = await t.page.locator('.mk-plot__key').textContent()
      await t.send('touchEnd', [[a[0], a[1] - 30, 0]]); await wait(t, 40)
      await t.send('touchEnd', []); await wait(t, 350)
      is(`a second finger on a ${what} takes nothing in hand and turns nothing`, mid === 'ratio' && (await hand()) === 'ratio' && /original/.test(tip) && (await t.value('release')) === was[0] && (await t.value('threshold')) === was[1], `${mid}, ${await hand()}, ${tip}`)
    }
    await t.close()
  },
  async turned() {
    const t = await open('place=chain&route=serial'), seen = async () => t.page.evaluate(() => { const p = document.querySelector('.mk-path').getBoundingClientRect(), r = document.querySelector('.mk-path [aria-current]').getBoundingClientRect(); return r.left >= p.left - 1 && r.right <= p.right + 1 })
    for (const line of ['add comp', 'add eq', 'add deess', 'add drive', 'add gate']) await command(t, line)
    const n = await t.page.locator('.mk-path button').count(), bad = []
    for (let i = 1; i < n - 1; i++) {
      await t.page.setViewportSize({ width: 375, height: 812 }); await wait(t, 60)
      const w = t.page.locator('.mk-path button').nth(i); await w.scrollIntoViewIfNeeded(); await w.tap(); await wait(t, 60)
      for (const [width, height] of [[375, 812], [812, 375], [320, 568], [568, 320], [375, 812]]) { await t.page.setViewportSize({ width, height }); await wait(t, 90); if (!(await seen())) bad.push([i, width, height]) }
    }
    is(`with ${n} words, the open one stays in view however the phone is turned`, n > 12 && !bad.length, JSON.stringify(bad))
    await t.close()
  },
  async labels() {
    const t = await open('place=new'), labels = () => t.page.locator('.mk-form__file .mk-button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
    const a = await labels(); await t.page.locator('.mk-form__file .mk-button').nth(1).tap(); await wait(t); const b = await labels()
    is('every pick button says of what', a.join() === 'Change the original song,Pick the off-vocal,Pick the original voice alone' && b[1] === 'Change the off-vocal', a.join() + ' | ' + b[1])
    const mute = []
    for (const q of ['place=chain', 'place=block', 'place=block&open=1', 'place=readings', 'place=daw', 'place=song', 'place=vocal', 'place=vocal&vocal=none', 'place=vocal&vocal=wrong', 'place=add', 'place=new', 'place=songs', 'place=look', 'place=block&sel=0']) {
      const u = await open(q), names = await u.page.locator('.mk-phone button, .mk-phone [role=slider], .mk-phone select, .mk-phone input').evaluateAll((all) => all.filter((e) => e.getClientRects().length && !(e.getAttribute('aria-label') || e.closest('label')?.textContent || e.textContent).trim()).map((e) => e.outerHTML.slice(0, 80)))
      if (names.length) mute.push([q, ...names]); await u.close()
    }
    is('nothing that can be pressed is without a name', !mute.length, JSON.stringify(mute))
    await t.close()
  },
})
for (const [k, fn] of Object.entries(tests)) if (!only || only.split(',').includes(k)) { try { await fn() } catch (e) { is(k, false, e.message.split('\n')[0]) } }
await browser.close()
console.log(`${good} ok, ${bad} bad`)
