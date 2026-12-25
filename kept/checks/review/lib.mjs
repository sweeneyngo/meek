// Shared helpers: open the drawing on a phone with real touch events.
import { createRequire } from 'node:module'
const require = createRequire('@TREE@/ui/package.json')
export const { chromium } = require('playwright')
export const ROOT = '@HERE@/review'
export const url = (which, q) => `file://${ROOT}/${which}/docs/style-guide/prototype/index.html?${q}`
export async function phone(browser, { which = 'branch', q = 'screen=phone', w = 375, h = 812, touch = true, motion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, reducedMotion: motion })
  const page = await ctx.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text().slice(0, 300)))
  await page.goto(url(which, q), { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(350)
  const cdp = await ctx.newCDPSession(page)
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: p[2] ?? i })) })
  const t = {
    page, ctx, cdp, errors, send,
    text: (sel) => page.locator(sel).first().innerText().catch(() => null),
    box: async (loc) => { const l = typeof loc === 'string' ? page.locator(loc).first() : loc; return l.boundingBox() },
    async tap(loc, wait = 60) {
      const b = await t.box(loc); if (!b) throw new Error('not there: ' + loc)
      await t.tapAt(b.x + b.width / 2, b.y + b.height / 2, wait)
    },
    async tapAt(x, y, wait = 60) { await send('touchStart', [[x, y]]); await send('touchEnd', []); await page.waitForTimeout(wait) },
    async drag(x, y, dx, dy, { steps = 10, end = 'touchEnd', wait = 170, hold = null } = {}) {
      await send('touchStart', [[x, y]])
      for (let i = 1; i <= steps; i++) { await send('touchMove', [[x + (dx * i) / steps, y + (dy * i) / steps]]); await page.waitForTimeout(8) }
      if (hold) await hold()
      await send(end, []); await page.waitForTimeout(wait)
    },
    word: (name) => page.locator('.mk-path button', { has: page.locator(`.mk-path__word:text-is("${name}")`) }),
    knob: (name) => page.locator(`.mk-knob--thumb:has(.mk-knob__label:text-is("${name}"))`),
    knobText: async (name) => (await page.locator(`.mk-knob--thumb:has(.mk-knob__label:text-is("${name}"))`).getAttribute('aria-valuetext')),
    hand: async () => (await page.locator('.mk-hand').count()) ? (await page.locator('.mk-hand').innerText()).replace(/\n/g, ' | ') : null,
    title: async () => (await page.locator('.mk-top').count()) ? (await page.locator('.mk-top').innerText()).replace(/\n/g, ' | ') : null,
    alive: async () => page.evaluate(() => document.getElementById('root')?.childElementCount ?? 'none, meek is left'),
    last: async () => (await page.locator('.mk-command__last').count()) ? page.locator('.mk-command__last').innerText() : null,
    shot: (name) => page.screenshot({ path: `${ROOT}/out/${name}.png` }),
  }
  return t
}
