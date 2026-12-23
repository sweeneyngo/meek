// Opens the built guides in Chrome, presses everything and says what broke. Keeps pictures of it.
//   node docs/guides/check.mjs <folder make.mjs built> <folder for pictures>
// Needs `pnpm -C ui install` and Chrome.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(new URL('../../ui/package.json', import.meta.url))('playwright')
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

/** At the first two everything is pressed. The others are each just past a point where the page is laid out anew. */
const WALKED = [1440, 375]
const SEEN = [1181, 1180, 901, 761, 521, 320]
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

/* ---------- what can be wrong, whatever was pressed. These run in the page. ---------- */
const looksWrong = () => {
  const wrong = []
  const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth
  if (extra > 0) wrong.push(`the page is ${extra}px too wide`)
  /** Where some text really ends, which can be past the box it is in. */
  function endOf(one) {
    const range = document.createRange()
    range.selectNodeContents(one)
    return range.getBoundingClientRect().right
  }
  function isCut(one, end) {
    for (let box = one; box !== document.body; box = box.parentElement) {
      if (getComputedStyle(box).overflowX !== 'visible' && end > box.getBoundingClientRect().right + 1) return true
    }
    return false
  }
  for (const one of document.querySelectorAll('main *, header *')) {
    const text = [...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim())
    if (!text || !one.checkVisibility() || one.matches('.aloud, option')) continue
    const name = `"${one.textContent.trim().slice(0, 30)}"`
    const end = endOf(one)
    if (/undefined|NaN|Infinity|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (parseFloat(getComputedStyle(one).fontSize) < 13) wrong.push(`${name} is too small`)
    if (isCut(one, end)) wrong.push(`${name} is cut off`)
    else if (end > innerWidth + 1) wrong.push(`${name} sticks out`)
  }
  for (const file of document.querySelectorAll('.file:has(i)')) {
    const [name, number] = [file.querySelector('span'), file.querySelector('i')]
    const beside = file.clientHeight < 40 && innerWidth > 360
    if (beside && endOf(name) > number.getBoundingClientRect().left + 1)
      wrong.push(`${name.textContent} is under its number`)
  }
  for (const canvas of document.querySelectorAll('canvas[role=img]')) {
    const dots = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    if (new Set(new Uint32Array(dots.buffer)).size < 2) {
      wrong.push(`the picture "${canvas.getAttribute('aria-label').slice(0, 30)}" is empty`)
    }
  }
  return wrong
}
/** How many marks the song's picture has along its top, where every line it found gets one. */
const countMarks = () => {
  const canvas = document.querySelector('.lines canvas')
  const top = new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, 1).data.buffer)
  const lit = abgr(getComputedStyle(document.documentElement).getPropertyValue('--ink').trim())
  return top.reduce((marks, dot, i) => marks + (dot === lit && top[i - 1] !== lit), 0)
}

/* ---------- opening it, and what every visit shares ---------- */
async function visit(width, more = {}) {
  const wrong = []
  const page = await chrome.newPage({ viewport: { width, height: 900 }, ...more })
  page.on('pageerror', (error) => wrong.push(error.message))
  page.on('console', (message) => message.type() === 'error' && wrong.push(message.text()))
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  // A strip that sticks to the top would cover whatever is photographed.
  await page.addStyleTag({ content: '.top { position: static !important }' })
  return {
    page,
    wrong,
    state: (what, about) => page.evaluate(what, about),
    look: async (when) => wrong.push(...(await page.evaluate(looksWrong)).map((what) => `${when}: ${what}`)),
    expect: (fine, what) => fine || wrong.push(what),
    keep: (selector, name) => page.locator(selector).screenshot({ path: join(pictures, `${name}-${width}.png`) }),
    button: (name, within = 'main') => page.locator(within).getByRole('button', { name, exact: true }),
    /** Waits until this clip is what sounds, and not the one before it. */
    sounds: (name) =>
      page.waitForFunction(async (one) => heard?.name === one && heard.source?.buffer === (await clips.get(one)), name),
    leave: async () => {
      await page.close()
      return [...new Set(wrong)].map((what) => `${width}px: ${what}`)
    },
  }
}
const isPressed = async (button) => (await button.getAttribute('aria-pressed')) === 'true'

/* ---------- the visits ---------- */
/** Each card starts, going to another keeps the place, and pressing again stops. */
async function pressCards({ page, state, sounds, expect }) {
  const cards = page.locator('.card button')
  for (const [i, name] of ['apart-original', 'apart-music', 'apart-voice'].entries()) {
    await cards.nth(i).click()
    await sounds(name)
    expect(await isPressed(cards.nth(i)), `the card for ${name} does not say it plays`)
    await page.waitForTimeout(250)
  }
  expect((await state(() => place('apart'))) > 0.05, 'going from one sound to the next loses the place')
  await cards.nth(2).click()
  expect((await state(() => heard)) === null, 'pressing a sound again does not stop it')
}

/** Every line has its readings, your voice follows the line, and the last two match. */
async function pressLines({ page, state, sounds, expect, keep, button }) {
  await button('you', '.matching__bar').click()
  const lines = page.locator('.line')
  const last = (await lines.count()) - 1
  for (let i = 0; i <= last; i++) {
    await lines.nth(i).click()
    await sounds(`heard-${Math.min(i, last - 1)}`)
    const [count, fine, all, none] = await state(() => {
      const rows = [...document.querySelectorAll('.mk-reading')]
      const missing = rows.filter((row) => row.querySelector('.mk-c-you').textContent === 'none')
      return [
        document.querySelector('.mk-meter__number').textContent,
        rows.filter((row) => row.classList.contains('is-ok')).length,
        rows.length,
        missing.every((row) => row.querySelector('.mk-lean span').style.left === '0%'),
      ]
    })
    expect(count === `${fine} of ${all}`, `line ${i} counts ${count}, and shows ${fine} of ${all}`)
    expect(none, `line ${i}: a reading that is not there has a bar as if it were close`)
    if (i >= last - 1) expect(fine === all, `line ${i} leaves ${all - fine} readings off`)
    if (i !== 0 && i !== 4) continue
    await page.waitForTimeout(350)
    await keep('.matching', `line-${i}`)
  }
  await button('original', '.matching__bar').click()
  await sounds('heard-original')
  await button('original', '.matching__bar').click()
  expect((await state(() => heard)) === null, 'the original does not stop')
  const [clipsHeard, different] = await state(async () => {
    const buffers = await Promise.all(clips.values())
    const prints = buffers.map((buffer) =>
      buffer.getChannelData(0).reduce((sum, value, i) => sum + value * (i % 97), 0),
    )
    return [clips.size, new Set(prints).size]
  })
  expect(clipsHeard === last + 4 && different === clipsHeard, `${clipsHeard} clips, ${different} of them different`)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('match', '.matching__bar').click()
  expect(await isPressed(lines.nth(last - 1)), 'without motion, match does not go straight to the end')
}

/** Every list and every file, and where they lead. */
async function pressMap({ page, state, look, expect, keep, button }) {
  for (const name of await page.locator('#map .mk-words button').allTextContents()) {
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
    const [picked, facts, seen, links] = await state(() => {
      const box = document.querySelector('.told').getBoundingClientRect()
      return [
        document.querySelectorAll('.file.is-picked').length,
        document.querySelectorAll('.told dd').length,
        box.top >= 0 && box.top < innerHeight,
        [...document.querySelectorAll('.told a')].map((link) => link.href),
      ]
    })
    expect(picked === 1 && facts >= 4, `file ${i + 1} says too little`)
    expect(seen, `pressing file ${i + 1} shows nothing you can see`)
    for (const link of links) {
      const [, path] = link.split('/blob/master/')
      expect(path && existsSync(ROOT + path), `file ${i + 1} links to ${link}`)
    }
  }
  await look('a file')
  await keep('#map', 'file')
  await page.locator('.told .other').first().press('Enter')
  const kept = await state(() => document.querySelector('.told').contains(document.activeElement))
  expect(kept, 'going on to another file by keyboard loses your place')
}

async function tryThemes({ page, state, look, expect, keep }, width) {
  const seen = new Set()
  for (const theme of await page.locator('.top option').allTextContents()) {
    await page.locator('.top select').selectOption(theme)
    seen.add(
      await state(
        () => getComputedStyle(document.body).backgroundColor + document.querySelector('.sum canvas').toDataURL(),
      ),
    )
    if (width === 1440 && ['paper', 'phosphor'].includes(theme)) await keep('#how', theme)
  }
  const all = await page.locator('.top option').count()
  expect(seen.size === all, `${all} themes, but only ${seen.size} look different`)
  await look('the last theme')
}

async function walk(width) {
  const here = await visit(width)
  await here.look('at first')
  await here.page.screenshot({ path: join(pictures, `top-${width}.png`) })
  await here.keep('#how', 'how')
  const [marks, lines] = [await here.state(countMarks), await here.state(() => SONG.song.lines.length)]
  here.expect(marks === lines, `${lines} lines are sung, and ${marks} are marked`)
  await pressCards(here)
  await pressLines(here)
  await pressMap(here)
  await tryThemes(here, width)
  return here.leave()
}

/** A look at how it is laid out, with little pressed. */
async function glance(width) {
  const here = await visit(width)
  await here.look('at first')
  await here.button('add a unit', '#map').click()
  await here.look('"add a unit"')
  await here.page.locator('.file').first().click()
  await here.look('a file')
  await here.page.screenshot({ path: join(pictures, `whole-${width}.png`), fullPage: true })
  return here.leave()
}

/** `match` goes through every line by itself and stops at the last, and pressing a line takes over from it. */
async function watchMatch() {
  const here = await visit(1440)
  const { page, state, expect, button } = here
  const now = () =>
    state(() => [...document.querySelectorAll('.line')].findIndex((line) => line.ariaPressed === 'true'))
  await button('match', '.matching__bar').click()
  const seen = [await now()]
  while (await button('stop', '.matching__bar').isVisible()) {
    await page.waitForTimeout(200)
    if (seen.at(-1) !== (await now())) seen.push(await now())
  }
  const last = (await page.locator('.line').count()) - 2
  expect(seen.join() === Array.from({ length: last + 1 }, (_, i) => i).join(), `match goes through ${seen.join(', ')}`)
  await button('match', '.matching__bar').click()
  await page.locator('.line').nth(3).click()
  await page.waitForTimeout(1500)
  expect((await now()) === 3, 'match goes on after you press a line')
  return here.leave()
}

/** The first picture of the guide at twice its size, for meek's README. */
async function takeForReadme() {
  const here = await visit(772, { deviceScaleFactor: 2 })
  // Without the word that starts the sound.
  await here.page.addStyleTag({ content: '.card .is-dim:first-child { display: none }' })
  await here.page.locator('.sum').screenshot({ path: join(pictures, 'apart.png') })
  return here.leave()
}

const visits = [...WALKED.map(walk), ...SEEN.map(glance), watchMatch(), takeForReadme()]
const wrong = (await Promise.all(visits)).flat()
await chrome.close()
server.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${[...WALKED, ...SEEN].join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
