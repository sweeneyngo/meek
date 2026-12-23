// Opens the built guides in Chrome at three widths, presses everything and says what broke. Keeps pictures of each.
//   node docs/guides/check.mjs <folder make.mjs built> <folder for pictures>
// Needs `pnpm -C ui install` and Chrome.
import { mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'

const { chromium } = createRequire(new URL('../../ui/package.json', import.meta.url))('playwright')
const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

const WIDTHS = [1440, 820, 375]
const KINDS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg' }

const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://here').pathname.replace(/\/$/, '/index.html')
  try {
    const file = readFileSync(join(resolve(built), path))
    response.writeHead(200, { 'Content-Type': KINDS[extname(path)] ?? 'text/plain' }).end(file)
  } catch {
    response.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }
})
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
const address = `http://127.0.0.1:${server.address().port}/guides/`

const chrome = await chromium.launch({
  channel: 'chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
})

/** What can be wrong with how the page looks, whatever was pressed. */
const looksWrong = () => {
  const wrong = []
  const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth
  if (extra > 0) wrong.push(`the page is ${extra}px too wide`)
  for (const one of document.querySelectorAll('main *, header *')) {
    const text = [...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim())
    if (!text || !one.checkVisibility()) continue
    const name = `"${one.textContent.trim().slice(0, 30)}"`
    if (/undefined|NaN|Infinity|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (parseFloat(getComputedStyle(one).fontSize) < 13) wrong.push(`${name} is too small`)
    if (getComputedStyle(one).overflow !== 'visible' && one.scrollWidth > one.clientWidth + 1)
      wrong.push(`${name} is cut off`)
    const box = one.getBoundingClientRect()
    if (box.right > innerWidth + 1 && !one.closest('.lines__parts')) wrong.push(`${name} sticks out`)
  }
  for (const canvas of document.querySelectorAll('canvas[role=img]')) {
    const dots = new Set(
      new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer),
    )
    if (dots.size < 2) wrong.push(`the picture "${canvas.getAttribute('aria-label').slice(0, 30)}" is empty`)
  }
  return wrong
}

async function walk(width) {
  const wrong = []
  const page = await chrome.newPage({ viewport: { width, height: 900 } })
  page.on('pageerror', (error) => wrong.push(error.message))
  page.on('console', (message) => message.type() === 'error' && wrong.push(message.text()))
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  // A strip that sticks to the top would cover whatever is photographed.
  await page.addStyleTag({ content: '.top { position: static !important }' })

  const look = async (when) => wrong.push(...(await page.evaluate(looksWrong)).map((what) => `${when}: ${what}`))
  const expect = (fine, what) => fine || wrong.push(what)
  const keep = (selector, name) => page.locator(selector).screenshot({ path: join(pictures, `${name}-${width}.png`) })
  const button = (name, within = 'main') => page.locator(within).getByRole('button', { name, exact: true })
  const isPressed = async (one) => (await one.getAttribute('aria-pressed')) === 'true'
  const state = (what) => page.evaluate(what)

  await look('at first')
  await page.screenshot({ path: join(pictures, `top-${width}.png`) })
  await keep('#how', 'how')

  // Sound: each card starts, going to another keeps the place, and pressing again stops.
  const cards = page.locator('.card button')
  for (let i = 0; i < 3; i++) {
    await cards.nth(i).click()
    await page.waitForFunction(
      (i) => heard?.name === ['apart-original', 'apart-music', 'apart-voice'][i] && heard.source,
      i,
    )
    expect(await isPressed(cards.nth(i)), `card ${i + 1} does not say it plays`)
    await page.waitForTimeout(250)
  }
  expect((await state(() => place('apart'))) > 0.05, 'going from one sound to the next loses the place')
  await cards.nth(2).click()
  expect((await state(() => heard)) === null, 'pressing a sound again does not stop it')

  // The log: every line has its readings, your voice follows the line, and the last ones match.
  await button('you', '.matching__bar').click()
  const lines = page.locator('.line')
  const last = (await lines.count()) - 1
  for (let i = 0; i <= last; i++) {
    await lines.nth(i).click()
    await page.waitForFunction((clip) => heard?.name === clip && heard.source, `heard-${Math.min(i, last - 1)}`)
    const shown = await state(() => [
      document.querySelectorAll('.mk-reading.is-ok').length,
      document.querySelector('.mk-meter__number').textContent,
    ])
    expect(shown[1] === `${shown[0]} of 8`, `line ${i} counts wrong: ${shown.join(', ')}`)
    if (i >= last - 1) expect(shown[0] === 8, `line ${i} leaves ${8 - shown[0]} readings off`)
    if (i === 0 || i === 4) await keep('.matching', `line-${i}`)
  }
  await button('original', '.matching__bar').click()
  await page.waitForFunction(() => heard?.name === 'heard-original' && heard.source)
  await button('original', '.matching__bar').click()
  expect((await state(() => heard)) === null, 'the original does not stop')
  await button('match', '.matching__bar').click()
  await page.waitForTimeout(1400)
  expect(await isPressed(lines.nth(1)), 'match does not go on to the first line')
  await button('stop', '.matching__bar').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('match', '.matching__bar').click()
  expect(await isPressed(lines.nth(last - 1)), 'without motion, match does not go straight to the end')

  // The map: every list and every file.
  const lists = await page.locator('#map .mk-words button').allTextContents()
  for (const name of lists) {
    await button(name, '#map').click()
    const [steps, lit] = await state(() => [
      document.querySelectorAll('.way li').length,
      document.querySelectorAll('.file.is-on').length,
    ])
    expect(steps > 0 && lit > 0, `"${name}" shows ${steps} steps and lights ${lit} files`)
    await look(`"${name}"`)
    if (name === 'turn a knob' || name === 'add a unit') await keep('#map', name.replaceAll(' ', '-'))
  }
  const files = page.locator('.file')
  const count = await files.count()
  for (let i = 0; i < count; i++) {
    await files.nth(i).click()
    const fine = await state(
      () =>
        document.querySelectorAll('.file.is-picked').length === 1 && document.querySelectorAll('.told dd').length >= 4,
    )
    expect(fine, `file ${i + 1} says too little`)
  }
  await look('a file')
  await keep('#map', 'file')
  await page.locator('.told .other').first().click()
  expect((await page.locator('.file.is-picked').count()) === 1, 'a file named below the map can not be pressed')

  for (const theme of await page.locator('.top option').allTextContents()) {
    await page.locator('.top select').selectOption(theme)
    if (width === 1440 && ['paper', 'phosphor'].includes(theme)) await keep('#how', theme)
  }
  await look('the last theme')
  await page.close()
  return [...new Set(wrong)].map((what) => `${width}px: ${what}`)
}

/** The first picture of the guide at twice its size, for meek's README. */
async function takeForReadme() {
  const page = await chrome.newPage({ viewport: { width: 772, height: 900 }, deviceScaleFactor: 2 })
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  // Next to each other even in this little room, and without the word that starts the sound.
  await page.addStyleTag({ content: '.card .is-dim:first-child { display: none }' })
  await page.locator('.sum').screenshot({ path: join(pictures, 'apart.png') })
  await page.close()
}

const [wrong] = await Promise.all([Promise.all(WIDTHS.map(walk)).then((all) => all.flat()), takeForReadme()])
await chrome.close()
server.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${WIDTHS.join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
