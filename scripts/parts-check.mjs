// Opens the built parts page in Chrome, tries every theme, typeface and part, and says what broke. Keeps pictures of it.
//   pnpm -C ui build:parts && node scripts/parts-check.mjs ui/dist-parts <folder for pictures>
// Needs Chrome. A part that is new to the library is tried too, without a word about it here.
import { mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'

const { chromium } = createRequire(new URL('../ui/package.json', import.meta.url))('playwright')
const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

/** The second and third are on either side of where the page is laid out anew. */
const WIDTHS = [1440, 821, 820, 375, 320]
const KINDS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' }

const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://here').pathname.replace(/\/$/, '/index.html')
  try {
    const file = readFileSync(join(resolve(built), path))
    response.writeHead(200, { 'Content-Type': KINDS[extname(path)] ?? 'application/octet-stream' }).end(file)
  } catch {
    response.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }
})
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
const address = `http://127.0.0.1:${server.address().port}/`
const chrome = await chromium.launch({ channel: 'chrome' })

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
  const strengthOf = (one) => above(one).reduce((all, box) => all * Number(getComputedStyle(box).opacity), 1)
  for (const one of document.querySelectorAll('header *, main *')) {
    const isField = one.matches('textarea, input, select')
    const hasText = [...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim())
    if (!(hasText || isField) || !one.checkVisibility() || one.matches('option')) continue
    const name = `"${(isField ? one.value : one.textContent).trim().slice(0, 30)}"`
    const range = document.createRange()
    range.selectNodeContents(one)
    const end = Math.max(range.getBoundingClientRect().right, one.getBoundingClientRect().right)
    if (/undefined|NaN|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (end > innerWidth + 1) wrong.push(`${name} runs over the edge`)
    if (one.scrollHeight > one.clientHeight + 1 && one.matches('textarea')) wrong.push(`${name} is cut off`)
    const css = getComputedStyle(one)
    const ground = groundOf(one)
    const [text, behind] = [
      light(seen(one instanceof SVGElement ? css.fill : css.color, ground, strengthOf(one))),
      light(seen(ground, ground)),
    ]
    const reads = Math.max(text, behind) / Math.min(text, behind)
    if (reads < 4.5) wrong.push(`${name} can't be read: ${reads.toFixed(1)}:1`)
  }
  // White means chosen: as the ground, or as a ring around it.
  for (const one of document.querySelectorAll('main [aria-pressed="true"]')) {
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

async function visit(width) {
  const wrong = new Set()
  const context = await chrome.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  // What is copied is only noted down, so that the clipboard of whoever runs this stays as it is.
  await context.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => void (window.copied = text)
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => wrong.add(error.message))
  page.on('console', (message) => message.type() === 'error' && wrong.add(message.text()))
  page.on('request', (request) => request.url().startsWith(address) || request.url().startsWith('data:') || wrong.add(`asks another site for ${request.url()}`))
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  return {
    page,
    expect: (fine, what) => fine || wrong.add(what),
    look: async (when) => (await page.evaluate(looksWrong)).forEach((what) => wrong.add(`${when}: ${what}`)),
    leave: async () => {
      await context.close()
      return [...wrong].map((what) => `${width}px: ${what}`)
    },
  }
}
const isOn = async (button) => (await button.getAttribute('aria-pressed')) === 'true'
/** A picture is drawn once the browser has found its size, which takes a frame. */
const nextFrame = (page) => page.evaluate(() => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready))))

/* ---------- the visits ---------- */
async function wearEverything({ page, look, expect }) {
  /** Presses every tile, and counts how many different things that gives. */
  async function each(tiles, nameOf, shows) {
    const seen = new Set()
    for (const tile of await tiles.all()) {
      const name = await nameOf(tile)
      await tile.click()
      await page.evaluate(() => document.fonts.ready)
      expect(await isOn(tile), `${name} is not marked as chosen`)
      await look(name)
      const missing = await page.evaluate(notLoaded)
      expect(missing.length === 0, `${name}: ${missing.join(', ')} did not come with the page`)
      seen.add(await page.evaluate(shows))
    }
    const all = await tiles.count()
    expect(all > 0 && seen.size === all, `${all} to choose from, but ${seen.size} look different, up to "${await nameOf(tiles.last())}"`)
  }
  const [themes, typefaces] = [page.locator('#themes button'), page.locator('#typefaces button')]
  const fonts = () => ['h1', 'main p'].map((one) => getComputedStyle(document.querySelector(one)).font).join()
  await each(themes, (tile) => tile.innerText(), () => getComputedStyle(document.body.parentElement).backgroundColor)
  await each(themes, (tile) => tile.innerText(), () => document.querySelector('#picture canvas').toDataURL())
  await each(typefaces, (tile) => tile.locator('.bar').innerText(), fonts)
}

/** In every part's drawing, what is picked becomes what its lines say, and what is chosen. */
async function pickEverything({ page, expect }) {
  for (const article of await page.locator('article').all()) {
    const name = await article.locator('h3').textContent()
    const lines = article.locator('textarea')
    expect((await article.locator('.wrong p').count()) === 0, `${name} does not draw its own lines`)
    const drawn = article.getByRole('group', { name: `${name}, drawn` })
    const box = await drawn.locator(':scope > *').first().boundingBox()
    expect(box && box.width > 8 && box.height > 8, `${name} draws nothing`)
    for (const button of await drawn.locator('button[aria-pressed]').all()) {
      const [before, was] = [await lines.inputValue(), await isOn(button)]
      await button.click()
      const [after, now] = [await lines.inputValue(), await isOn(button)]
      const word = `"${await button.textContent()}"`
      expect(was || now, `${name}: ${word} can't be picked`)
      expect((before !== after) === (was !== now), `${name}: the lines and the drawing disagree after a press on ${word}`)
    }
    for (const list of await drawn.locator('select').all()) {
      for (const choice of await list.locator('option').allTextContents()) {
        await list.selectOption(choice)
        expect((await lines.inputValue()).includes(`[${choice}]`), `${name}: "${choice}" is picked, and the lines don't say so`)
      }
    }
    await article.getByRole('button', { name: /^copy lines/ }).click()
    expect((await page.evaluate(() => window.copied)) === (await lines.inputValue()), `${name}: its lines are not what is copied`)
  }
}

/** Goes through the page by keyboard, there and back. Wherever that gets you, you can see where you are. */
async function goByKeyboard(here) {
  const { page, expect } = here
  await page.evaluate(() => scrollTo(0, 0))
  await page.locator('header a').first().focus()
  const there = await tabThrough(here, 'Tab')
  const all = await page.locator('main button, main textarea, main select, main a').count()
  expect(there >= all, `the keyboard gets to ${there} places, and there are ${all}`)
  await page.locator('main button, main textarea').last().focus()
  const back = await tabThrough(here, 'Shift+Tab')
  expect(back >= all - 1, `backwards, the keyboard gets to ${back} places, and there are ${all}`)
}
async function tabThrough({ page, expect }, key) {
  const reached = new Set()
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press(key)
    const [place, name, isSeen, isCovered] = await page.evaluate(() => {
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
      const { top, bottom } = one.getBoundingClientRect()
      const header = document.querySelector('header')
      const free = header.contains(one) ? 0 : header.getBoundingClientRect().bottom
      // In a field, the browser only sees to it that the line you are on is in view.
      const isCovered = Math.min(bottom, innerHeight) - Math.max(top, free) < Math.min(bottom - top, one.matches('textarea') ? 40 : Infinity)
      return [[...document.querySelectorAll('*')].indexOf(one), one.textContent.trim().slice(0, 24) || one.ariaLabel, ring || edge, isCovered]
    })
    if (reached.has(place) || name === null) break
    reached.add(place)
    expect(isSeen, `"${name}" doesn't show that the keyboard is on it`)
    expect(!isCovered, `"${name}" is out of sight when the keyboard gets to it with ${key}`)
  }
  return reached.size
}

/** Typing draws at once, a line that is wrong says so, and all of it is still there after a reload. */
async function typeAndComeBack({ page, expect, look }) {
  const [lines, board] = [page.locator('#draw textarea'), page.locator('#draw')]
  await lines.fill('theme paper\nfont code\npicture words\nlook amber terminal\n  picture words\n  words hear original [you] dry\nbuton match')
  await nextFrame(page)
  expect((await board.locator('.wrong').innerText()).startsWith('! line 7: no part called "buton"'), 'a wrong line is not named')
  await look('a wrong line')
  const [around, inside] = await board.locator('.look').evaluateAll((all) => all.map((one) => [getComputedStyle(one).backgroundColor, getComputedStyle(one).fontFamily.split(',')[0]].join(' ')))
  expect(around === 'rgb(231, 225, 208) "JetBrains Mono"', `a drawing in paper and code wears ${around}`)
  expect(inside === 'rgb(11, 7, 3) VT323', `a look in amber and terminal inside it wears ${inside}`)
  const [outer, inner] = await board.locator('canvas').evaluateAll((all) =>
    all.map((one) => [...new Set(new Uint32Array(one.getContext('2d').getImageData(0, 0, one.width, one.height).data.buffer))]),
  )
  expect(!outer.some((dot) => dot !== 0 && inner.includes(dot)), 'a picture in a look has the colors around it')
  await board.getByRole('button', { name: 'dry', exact: true }).click()
  expect((await lines.inputValue()).includes('you [dry]'), 'a pick in your drawing does not reach its lines')
  await lines.fill(`button ${'long'.repeat(60)}`)
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(extra === 0, `a very long word makes the page ${extra}px too wide`)
  await lines.fill('pane mine\n  words hear original [you] dry')
  await page.locator('#themes button', { hasText: 'paper' }).click()
  await page.locator('#typefaces button', { hasText: 'code' }).click()
  const state = () => page.evaluate(() => [document.querySelector('#draw textarea').value, getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).fontFamily].join())
  const before = await state()
  await page.reload({ waitUntil: 'networkidle' })
  expect((await state()) === before, 'a reload loses the drawing, the theme or the typeface')
  const licenses = await page.request.get(await page.locator('#typefaces a').evaluate((link) => link.href))
  expect(licenses.ok() && (await licenses.text()).includes('SIL OPEN FONT LICENSE'), 'the licenses of the typefaces are not there')
}

async function walk(width) {
  const here = await visit(width)
  await here.look('at first')
  await here.page.screenshot({ path: join(pictures, `parts-${width}.png`), fullPage: true })
  await wearEverything(here)
  await pickEverything(here)
  await here.look('after every pick')
  await goByKeyboard(here)
  await typeAndComeBack(here)
  await here.page.screenshot({ path: join(pictures, `parts-paper-${width}.png`), fullPage: true })
  return here.leave()
}

const wrong = (await Promise.all(WIDTHS.map(walk))).flat()
await chrome.close()
server.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${WIDTHS.join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
