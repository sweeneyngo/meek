// Opens the built parts page in Chrome, tries every theme, typeface and part, and says what broke. Keeps pictures of it.
//   pnpm -C ui build:parts && node scripts/parts-check.mjs ui/dist/parts <folder for pictures>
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
  const light = (color) => {
    canvas.fillStyle = color
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const groundOf = (one) => {
    const ground = getComputedStyle(one).backgroundColor
    return ground === 'rgba(0, 0, 0, 0)' && one.parentElement ? groundOf(one.parentElement) : ground
  }
  for (const one of document.querySelectorAll('header *, main *')) {
    const hasText = [...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim())
    if (!(hasText || one.matches('textarea')) || !one.checkVisibility() || one.matches('option')) continue
    const name = `"${(one.value ?? one.textContent).trim().slice(0, 30)}"`
    const range = document.createRange()
    range.selectNodeContents(one)
    const end = Math.max(range.getBoundingClientRect().right, one.getBoundingClientRect().right)
    if (/undefined|NaN|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (end > innerWidth + 1) wrong.push(`${name} runs over the edge`)
    if (one.scrollHeight > one.clientHeight + 1 && one.matches('textarea')) wrong.push(`${name} is cut off`)
    const [text, ground] = [light(getComputedStyle(one).color), light(groundOf(one))]
    const reads = Math.max(text, ground) / Math.min(text, ground)
    if (reads < 4.5) wrong.push(`${name} can't be read: ${reads.toFixed(1)}:1`)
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

/* ---------- the visits ---------- */
async function wearEverything({ page, look, expect }) {
  const seen = new Set()
  for (const tile of await page.locator('#themes button').all()) {
    const name = (await tile.textContent()).trim()
    await tile.click()
    await look(name)
    expect(await isOn(tile), `${name} is not marked as chosen`)
    seen.add(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor + document.querySelector('canvas').toDataURL()))
  }
  const themes = await page.locator('#themes button').count()
  expect(themes > 0 && seen.size === themes, `${themes} themes, but ${seen.size} look different`)
  for (const tile of await page.locator('#typefaces button').all()) {
    const name = (await tile.locator('.bar').textContent()).trim()
    await tile.click()
    await page.evaluate(() => document.fonts.ready)
    await look(name)
    const missing = await page.evaluate(notLoaded)
    expect(missing.length === 0, `${name}: ${missing.join(', ')} did not come with the page`)
  }
}

/** In every part's drawing, what is picked becomes what its lines say, and the only one that is chosen. */
async function pickEverything({ page, expect }) {
  for (const article of await page.locator('article').all()) {
    const name = await article.locator('h3').textContent()
    const lines = article.locator('textarea')
    expect((await article.getByRole('alert').count()) === 0, `${name} does not draw its own lines`)
    const drawn = article.getByRole('group', { name: `${name}, drawn` })
    const box = await drawn.locator(':scope > *').first().boundingBox()
    expect(box && box.width > 8 && box.height > 8, `${name} draws nothing`)
    for (const button of await drawn.locator('button[aria-pressed]').all()) {
      const [before, was] = [await lines.inputValue(), await isOn(button)]
      await button.click()
      const [after, now] = [await lines.inputValue(), await isOn(button)]
      expect((before !== after) === (was !== now), `${name}: the lines and the drawing disagree after a press on "${await button.textContent()}"`)
    }
    for (const list of await drawn.locator('select').all()) {
      for (const choice of await list.locator('option').allTextContents()) {
        await list.selectOption(choice)
        expect((await lines.inputValue()).includes(`[${choice}]`), `${name}: "${choice}" is picked, and the lines don't say so`)
      }
    }
  }
}

/** Typing draws at once, a line that is wrong says so, and all of it is still there after a reload. */
async function typeAndComeBack({ page, expect }) {
  const [lines, board] = [page.locator('#draw textarea'), page.locator('#draw')]
  await lines.fill('theme amber\npane mine\n  words hear original [you] dry\n  buton match')
  expect(/^! line 4: no part called "buton"/.test(await board.getByRole('alert').textContent()), 'a wrong line is not named')
  await board.getByRole('button', { name: 'dry', exact: true }).click()
  expect((await lines.inputValue()).includes('you [dry]'), 'a pick in your drawing does not reach its lines')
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
  await typeAndComeBack(here)
  await here.page.screenshot({ path: join(pictures, `parts-paper-${width}.png`), fullPage: true })
  return here.leave()
}

const wrong = (await Promise.all(WIDTHS.map(walk))).flat()
await chrome.close()
server.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${WIDTHS.join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
