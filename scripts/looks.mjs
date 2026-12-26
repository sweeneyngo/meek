// What a page has to get right whatever is on it, for the checks that open one in Chrome, and what it was doing when it didn't.
import { join } from 'node:path'

/* ---------- what can be wrong, whatever was picked. These run in the page. ---------- */
const looksWrong = () => {
  const wrong = []
  const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth
  if (extra > 0) wrong.push(`the page is ${extra}px too wide`)
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  /** Red, green and blue as they are seen: a color laid over another. */
  const seen = (color, over, strength = 1) => {
    canvas.globalAlpha = 1
    canvas.fillStyle = over
    canvas.fillRect(0, 0, 1, 1)
    canvas.globalAlpha = strength
    canvas.fillStyle = color
    canvas.fillRect(0, 0, 1, 1)
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  const light = (rgb) => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const above = (one) => (one ? [one, ...above(one.parentElement)] : [])
  const isClear = (color) => /^rgba\(.*, 0\)$/.test(color)
  const groundOf = (one) => above(one).map((box) => getComputedStyle(box).backgroundColor).find((color) => !isClear(color)) ?? '#fff'
  /** What scrolls sideways may be wider than the page, as long as you can get to all of it. */
  const isScrolled = (one) => above(one.parentElement).some((box) => /auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth && box.getBoundingClientRect().right <= innerWidth + 1)
  const strengthOf = (one) => above(one).reduce((all, box) => all * Number(getComputedStyle(box).opacity), 1)
  for (const one of document.querySelectorAll('#app *')) {
    const isField = one.matches('textarea, input, select')
    const hasText = [...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim())
    if (!(hasText || isField) || !one.checkVisibility() || one.matches('option')) continue
    const name = `"${(isField ? one.value : one.textContent).trim().slice(0, 30)}"`
    const css = getComputedStyle(one)
    const range = document.createRange()
    range.selectNodeContents(one)
    // Text that ends in dots where there is no room for it stays in its own box.
    const text = css.textOverflow === 'ellipsis' && css.overflowX === 'hidden' ? 0 : range.getBoundingClientRect().right
    const end = Math.max(text, one.getBoundingClientRect().right)
    if (/undefined|NaN|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (end > innerWidth + 1 && !isScrolled(one)) wrong.push(`${name} runs over the edge`)
    if (one.scrollHeight > one.clientHeight + 1 && one.matches('textarea')) wrong.push(`${name} is cut off`)
    const ground = groundOf(one)
    const [front, behind] = [
      light(seen(one instanceof SVGElement ? css.fill : css.color, ground, strengthOf(one))),
      light(seen(ground, ground)),
    ]
    const reads = Math.max(front, behind) / Math.min(front, behind)
    if (reads < 4.5) wrong.push(`${name} can't be read: ${reads.toFixed(1)}:1`)
  }
  // White means chosen: as the ground, or as a ring around it.
  for (const one of document.querySelectorAll('[aria-pressed="true"], [aria-selected="true"]')) {
    const css = getComputedStyle(one)
    const [r, g, b] = seen(css.getPropertyValue('--ink'), '#000')
    const white = `rgb(${r}, ${g}, ${b})`
    if (css.backgroundColor !== white && !css.boxShadow.includes(white)) wrong.push(`"${one.textContent.trim()}" is chosen and doesn't look it`)
  }
  for (const picture of document.querySelectorAll('canvas')) {
    const { data } = picture.getContext('2d').getImageData(0, 0, picture.width, picture.height)
    if (!data.some((v) => v > 0)) wrong.push(`the picture "${picture.ariaLabel}" is empty`)
  }
  return wrong
}
/** Typefaces the page asks for that never came. */
const notLoaded = () => {
  const root = getComputedStyle(document.documentElement)
  const asked = ['--title-font', '--text-font', '--jp-font'].map((name) => /'([^']+)'/.exec(root.getPropertyValue(name))[1])
  const came = new Set([...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family.replaceAll('"', '')))
  return asked.filter((family) => !came.has(family))
}

/* ---------- what a page was doing when a step failed ---------- */
/** Runs in the page before anything of its own: what became of the last press, and when nothing else could run. */
const takeNotes = () => {
  window.notes = { clicks: 0, press: [], busy: [] }
  new PerformanceObserver((list) => notes.busy.push(...list.getEntries().map(({ startTime, duration }) => [startTime, duration]))).observe({ type: 'longtask' })
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu', 'click']) {
    const note = ({ target }) => {
      if (type === 'pointerdown') notes.press = []
      if (type === 'click') notes.clicks += 1
      const on = target.closest?.('button, [aria-label]') ?? target
      notes.press.push([type, performance.now(), on.ariaLabel || on.textContent?.trim().slice(0, 30)])
    }
    window.addEventListener(type, note, { capture: true, passive: true })
  }
}
const sayNow = async () => {
  const [now, { press, busy }] = [performance.now(), notes]
  const frame = await Promise.race([new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(() => ready(`${Math.round(performance.now() - now)} ms`)))), new Promise((ready) => setTimeout(ready, 2000, 'more than 2 s'))])
  const longest = Math.max(0, ...busy.filter(([at, took]) => at + took > now - 10000).map(([, took]) => took))
  const text = (one) => document.querySelector(one)?.innerText.replace(/\s+/g, ' ').trim()
  const became = press.map(([type, at], i) => (i === 0 ? type : `${type} ${Math.round(at - press[0][1])} ms later`)).join(', ')
  return [
    `the title says "${text('.top .name') ?? document.title}"`,
    `it shows ${[...document.querySelectorAll('[data-pane]')].map((one) => one.dataset.pane).join(', ') || 'no pane'}${text('.note') ? ` with "${text('.note')}"` : ''}`,
    `in the last 10 s its main thread was blocked for ${Math.round(longest)} ms at most`,
    `two frames take ${frame}`,
    press.length > 0 ? `the last press was on "${press[0][2]}", ${((now - press[0][1]) / 1000).toFixed(1)} s ago: ${became}` : 'nothing was pressed',
  ].join('; ')
}
/** The state of a page in words. One that hangs doesn't answer at all. */
async function stateOf(page) {
  const asked = Date.now()
  const said = page.evaluate(sayNow).then((state) => `the page answered after ${Date.now() - asked} ms: ${state}`, (error) => `the page could not be asked: ${error.message}`)
  return Promise.race([said, new Promise((ready) => setTimeout(ready, 5000, 'the page did not answer for 5 s'))])
}

/** So that no picture lies over another. */
let pictured = 0
/** Opens a page at a width and writes down whatever goes wrong on it, until you `leave`. With a folder in `failed`, what goes wrong first also leaves a picture there. */
export async function visit({ address, chrome, failed }, { path = '', width, height = 900, before = () => {}, isPhone = false }) {
  const [wrong, states] = [new Set(), []]
  const context = await chrome.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...(isPhone && { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }) })
  // What is copied is only noted down, so that the clipboard of whoever runs this stays as it is.
  await context.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => void (window.copied = text)
    // For a check that fails now and then: whether the browser has let the sound start.
    window.AudioContext = class extends AudioContext {
      constructor(...given) {
        super(...given)
        window.sounding = this
      }
    }
  })
  await context.addInitScript(takeNotes)
  const page = await context.newPage()
  /** Asks right away, because the next step changes the page. The first few are enough to go by. */
  async function keepState(what) {
    const state = await stateOf(page)
    const path = failed && join(failed, `failed-${width}-${(pictured += 1)}.png`)
    const picture = path ? await page.screenshot({ path, timeout: 5000 }).then(() => `, picture ${path}`, () => ', and no picture could be taken') : ''
    return `after "${what.split('\n', 1)[0]}": ${state}${picture}`
  }
  const expect = (fine, what) => {
    if (fine || wrong.has(what)) return
    wrong.add(what)
    if (states.length < 3) states.push(keepState(what))
  }
  page.on('pageerror', (error) => wrong.add(error.message))
  page.on('console', (message) => message.type() === 'error' && wrong.add(message.text()))
  page.on('request', (request) => /^(data|blob):/.test(request.url()) || request.url().startsWith(address) || wrong.add(`asks another site for ${request.url()}`))
  await before(page)
  await page.goto(address + path, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  return {
    page,
    expect,
    look: async (when) => {
      await nextFrame(page)
      for (const what of await page.evaluate(looksWrong)) wrong.add(`${when}: ${what}`)
    },
    /** Typefaces that a look asks for have to come with the page. */
    wears: async (name) => {
      await page.evaluate(() => document.fonts.ready)
      const missing = await page.evaluate(notLoaded)
      if (missing.length > 0) wrong.add(`${name}: ${missing.join(', ')} did not come with the page`)
    },
    leave: async () => {
      const asked = await Promise.all(states)
      await context.close()
      return [...wrong, ...asked].map((what) => `${width}px: ${what}`)
    },
  }
}
/** One step after the other. One that throws is written down, and the next goes on from wherever the page is then. */
export async function takeSteps(here, steps, ...given) {
  for (const step of steps) await step(here, ...given).catch((error) => here.expect(false, `${step.name}: ${error.message}`))
}
export const isOn = async (button) => (await button.getAttribute('aria-pressed')) === 'true'
/** A picture is drawn once the browser has found its size, which takes a frame. */
export const nextFrame = (page) => page.evaluate(() => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready))))

/** Presses Tab until it comes round, and counts the places it gets to. Wherever that is, you can see that you are there. */
export async function tabThrough({ page, expect }, key) {
  const reached = new Set()
  let last = {}
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press(key)
    const [place, name, isSeen, isCovered, text] = await page.evaluate(() => {
      const one = document.activeElement
      const css = getComputedStyle(one)
      if (one === document.body) return [-1, null, false]
      const isClear = /^rgba\(.*, 0\)$/.test(css.outlineColor)
      // The ring of a chosen tile ends 4px out, and this one has to stand clear of it.
      const isApart = !css.boxShadow.includes('0px 4px') || parseFloat(css.outlineOffset) >= 4
      const ring = css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 && !isClear && isApart
      // A field shows it with its own edge.
      const rest = one.cloneNode()
      one.after(rest)
      const edge = one.matches('textarea') && getComputedStyle(rest).borderColor !== css.borderColor
      rest.remove()
      const { top, bottom, left } = one.getBoundingClientRect()
      const [header, line] = [document.querySelector('header'), document.querySelector('.docked')]
      const { top: over, bottom: under } = header.getBoundingClientRect()
      // A copy to try has a label above the header.
      const free = header.contains(one) || bottom <= over ? 0 : under
      // What stands beside the line isn't under it.
      const end = !line || line.contains(one) || left >= line.getBoundingClientRect().right ? innerHeight : line.getBoundingClientRect().top
      // In a field, the browser only sees to it that the line you are on is in view: 19px, and what is over it.
      const isCovered = Math.min(bottom, end) - Math.max(top, free) < Math.min(bottom - top, one.matches('textarea') ? 28 : Infinity)
      // A number that stays with it, also when a list before it closes.
      const places = (window.places ??= [])
      if (!places.includes(one)) places.push(one)
      return [places.indexOf(one), one.textContent.trim().slice(0, 24) || one.ariaLabel, ring || edge, isCovered, one.value]
    })
    // On a command line, Tab first fills in what fits.
    const isFilledIn = place === last.place && text !== last.text
    if ((reached.has(place) && !isFilledIn) || name === null) break
    last = { place, text }
    reached.add(place)
    expect(isSeen, `"${name}" doesn't show that the keyboard is on it`)
    expect(!isCovered, `"${name}" is out of sight when the keyboard gets to it with ${key}`)
  }
  return reached.size
}
