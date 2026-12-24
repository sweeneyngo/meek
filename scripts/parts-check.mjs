// Opens the built parts page in Chrome, tries every theme, typeface and part, and says what broke. Keeps pictures of it.
//   pnpm -C ui build:parts && node scripts/parts-check.mjs ui/dist-parts <folder for pictures>
// Needs Chrome. A part that is new to the library is tried too, without a word about it here.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openSite } from './chrome.mjs'
import { isOn, nextFrame, tabThrough, visit } from './looks.mjs'

const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

/** The second and third are on either side of where the page is laid out anew. */
const WIDTHS = [1440, 821, 820, 375, 320]
const site = await openSite(built)

/* ---------- the visits ---------- */
async function wearEverything({ page, look, expect, wears }) {
  /** Presses every tile, and counts how many different things that gives. */
  async function each(tiles, nameOf, shows) {
    const seen = new Set()
    for (const tile of await tiles.all()) {
      const name = await nameOf(tile)
      await tile.click()
      await wears(name)
      expect(await isOn(tile), `${name} is not marked as chosen`)
      await look(name)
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

/** A command line can be drawn open, to pick from. It leaves the keyboard to whoever is typing, and closes once someone was in it. */
async function drawAnOpenLine({ page, expect, look }) {
  const [lines, board, tile] = [page.locator('#draw textarea'), page.locator('#draw'), page.locator('#themes button').first()]
  const [field, rows] = [board.getByRole('combobox'), board.getByRole('option')]
  const [above, text, top] = ['picture words\n'.repeat(10), 'commandline theme: ice cold glass, [amber] one amber tube', () => page.evaluate(() => scrollY)]
  await page.evaluate(() => scrollTo(0, 0))
  await lines.fill(above)
  const before = await top()
  await lines.pressSequentially(text)
  expect((await lines.inputValue()) === above + text, `a line that is drawn open takes the keyboard after "${(await lines.inputValue()).slice(above.length)}"`)
  expect((await top()) === before, `typing a line that is drawn further down scrolls the page from ${before} to ${await top()}`)
  for (let i = 0; i < 5; i++) await page.keyboard.down('Backspace')
  await page.keyboard.up('Backspace')
  expect((await lines.inputValue()) === above + text.slice(0, -5), `Backspace, held down, leaves "${(await lines.inputValue()).slice(above.length)}"`)
  await tile.click()
  await nextFrame(page)
  expect((await rows.count()) === 2, `after a press beside it, a line that is drawn open lists ${await rows.count()} of 2`)
  await look('a line that is drawn open')
  await field.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  const said = board.getByRole('button', { name: 'Type a command, theme ice', exact: true })
  expect((await said.count()) === 1 && (await isFocused(said)), 'a pick in a drawn line does not show, or the focus is lost')
  await said.click()
  expect((await field.count()) === 1 && (await isFocused(field)), 'a drawn line does not open')
  await tile.click()
  await field.waitFor({ state: 'detached', timeout: 2000 }).catch(() => expect(false, 'a drawn line stays open after a press beside it'))
}
const isFocused = (one) => one.evaluate((element) => element === document.activeElement)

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
  const here = await visit(site, { width })
  await here.look('at first')
  await here.page.screenshot({ path: join(pictures, `parts-${width}.png`), fullPage: true })
  await wearEverything(here)
  await pickEverything(here)
  await here.look('after every pick')
  await goByKeyboard(here)
  await drawAnOpenLine(here).catch((error) => here.expect(false, `a line that is drawn open: ${error.message}`))
  await typeAndComeBack(here)
  await here.page.screenshot({ path: join(pictures, `parts-paper-${width}.png`), fullPage: true })
  return here.leave()
}

const wrong = (await Promise.all(WIDTHS.map(walk))).flat()
await site.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${WIDTHS.join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
