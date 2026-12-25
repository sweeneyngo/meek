// The page in the new look on a phone, with real touches: for page-check.mjs, and by itself from an empty meek to a match.
//   MEEK_HOME=$(mktemp -d) target/release/meek serve --port 7979
//   node scripts/thumb.mjs http://127.0.0.1:7979/ <folder with original.mp3, inst.mp3 and vocal.mp3> <folder for pictures>
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromeAt } from './chrome.mjs'
import { nextFrame, tabThrough, visit } from './looks.mjs'

/** The first is a phone, the second the smallest one that is sold, and the third a tablet. */
export const PHONES = [[375, 812], [320, 568], [820, 1180]]

/* ---------- what is on the screen ---------- */
const title = async (page) => (await page.locator('.top .name span').first().innerText()).trim().toLowerCase()
const said = async (page) => (await page.locator('.docked [role="status"]').first().textContent()).trim()
const word = (page, name) => page.locator('.path button', { has: page.locator('.word', { hasText: new RegExp(`^${name}$`) }) })
const knob = (page, name) => page.locator(`.open-block .knob[aria-label$="${name}"]`)
const reads = async (page, name) => knob(page, name).getAttribute('aria-valuetext')
const middle = async (one) => {
  const { x, y, width, height } = await one.boundingBox()
  return [x + width / 2, y + height / 2]
}

/** What has to be so in every pane. Whatever can be pressed is as large as a thumb, and nothing moves the page. */
const forThumbs = () => {
  const wrong = []
  const page = document.querySelector('.phone')
  if (page.scrollHeight > page.clientHeight || page.scrollWidth > page.clientWidth || scrollY > 0) wrong.push('the page itself can be scrolled')
  for (const one of page.querySelectorAll('button, select, input, [role="slider"]')) {
    const { width, height } = one.getBoundingClientRect()
    if (one.checkVisibility() && Math.min(width, height) < 43.5) wrong.push(`"${one.ariaLabel ?? one.textContent.trim()}" is ${Math.round(width)} by ${Math.round(height)}`)
  }
  // In an open block nothing scrolls, so nothing in it may be cut off.
  for (const one of page.querySelectorAll('.open-block .knob, .open-block .in-hand, .open-block .plot')) {
    const [own, around] = [one.getBoundingClientRect(), document.querySelector('.middle').getBoundingClientRect()]
    if (own.top < around.top || own.bottom > around.bottom + 1 || own.right > innerWidth + 1 || one.scrollWidth > one.clientWidth + 1) wrong.push(`"${one.ariaLabel ?? one.className}" is cut off`)
  }
  return wrong
}

/** Real touches, one finger at a time. */
async function fingerOn(page) {
  const phone = await page.context().newCDPSession(page)
  const send = (type, ...at) => phone.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y]) => ({ x, y, radiusX: 12, radiusY: 12 })) })
  return {
    phone,
    /** Goes down in the middle of something and on by this much, a little at a time. The phone can take the finger away before it lets go. */
    async drag(one, dx, dy, end = 'touchEnd') {
      const [x, y] = await middle(one)
      await send('touchStart', [x, y])
      for (let i = 1; i <= 12; i++) {
        await send('touchMove', [x + (dx * i) / 12, y + (dy * i) / 12])
        await nextFrame(page)
      }
      await send(end)
      await nextFrame(page)
    },
  }
}

/** Opens the page on a phone. `see` looks at a pane by its name, and keeps a picture of it in a folder. */
export async function onPhone(site, { width, height, path = 'new.html', before, pictures }) {
  const here = await visit(site, { path, width, height, before, isPhone: true })
  const { page, expect, look } = here
  const see = async (name) => {
    await nextFrame(page)
    await look(name)
    for (const what of await page.evaluate(forThumbs)) expect(false, `${name}: ${what}`)
    if (pictures) await page.screenshot({ path: join(pictures, `phone-${width}-${name.replaceAll(' ', '-')}.png`) })
  }
  /** Something from the list under the title. */
  const pick = async (name) => {
    await page.locator('.top .name').tap()
    await page.locator('.top .list').getByRole('button', { name, exact: true }).tap()
  }
  return { ...here, ...(await fingerOn(page)), see, pick }
}

/* ---------- the steps ---------- */
/** From the chain to a block, and its knobs under a thumb. */
async function turnKnobs({ page, expect, drag, see }) {
  await page.locator('.steps .open', { hasText: 'comp' }).tap()
  expect((await title(page)) === 'comp', `a press on a row of the chain opens "${await title(page)}"`)
  await see('comp')
  const [ratio, first] = [knob(page, 'ratio'), await reads(page, 'ratio')]
  await ratio.tap()
  expect((await reads(page, 'ratio')) === first, 'a press on a knob turns it')
  const [over, under] = [await page.locator('.in-hand .number').boundingBox(), await ratio.boundingBox()]
  expect((await page.locator('.in-hand').innerText()).includes(first) && over.y + over.height <= under.y, `a knob in hand doesn't show its ${first} above the thumb`)
  await drag(ratio, 0, -90)
  const turned = await reads(page, 'ratio')
  expect(parseFloat(turned) > parseFloat(first), `a thumb that goes up turns the ratio from ${first} to ${turned}`)
  await drag(ratio, 60, 0, 'touchCancel')
  expect((await reads(page, 'ratio')) === turned, `a call that takes the thumb away leaves ${await reads(page, 'ratio')}, and it was ${turned}`)
  // Low on its range, a hundredth of it is too little to read.
  await drag(ratio, -200, 0)
  const lowest = await reads(page, 'ratio')
  await page.getByRole('button', { name: 'ratio, a little more' }).tap()
  expect(parseFloat(await reads(page, 'ratio')) > parseFloat(lowest), `one step more than ${lowest} is ${await reads(page, 'ratio')}`)
  for (let i = 0; i < 3; i++) await page.locator('.beside', { hasText: 'undo' }).tap()
  expect((await reads(page, 'ratio')) === first, `an undo for each thing a thumb did leaves ${await reads(page, 'ratio')}, and it was ${first}`)

  // The demo vocal is too quiet, however it was packed.
  await word(page, 'fader').tap()
  const [more, target, start] = [page.getByRole('button', { name: 'level, a little less' }), page.locator('.in-hand button.target'), await reads(page, 'level')]
  await more.tap()
  const [stepped, wish, at] = [await reads(page, 'level'), (await target.innerText()).replace('→ ', ''), await middle(more)]
  expect(parseFloat(stepped) < parseFloat(start), `one step less than ${start} is ${stepped}`)
  await target.tap()
  await target.waitFor({ state: 'detached' })
  expect((await reads(page, 'level')) === wish && (await middle(more)).join() === at.join(), `the target ${wish} leaves ${await reads(page, 'level')}, or the buttons beside it move`)
}

/** Everywhere else, by the line of the chain and by the title. A thumb on the song goes through the song, and nothing else. */
async function goAround({ page, expect, drag, see, pick }) {
  for (const name of ['eq', 'verb', 'echo', 'fader']) {
    await word(page, name).tap()
    expect((await title(page)) === name, `"${name}" in the chain opens "${await title(page)}"`)
    await see(name)
  }
  await word(page, 'mix').tap()
  await see('chain')
  for (const name of ['readings', 'in your DAW']) {
    await page.locator('.views').getByRole('button', { name }).tap()
    await see(name)
  }
  await page.locator('.deck .song').tap()
  await see('song')
  const clock = () => page.locator('.deck .clock').innerText()
  const before = await clock()
  await drag(page.locator('.wave'), 60, -120)
  expect((await clock()) !== before && (await page.evaluate(() => [...document.querySelectorAll('.phone, .phone *')].every((one) => one.scrollTop === 0))), `a thumb on the song goes from ${before} to ${await clock()}, or moves the page`)
  await page.getByRole('button', { name: 'close song' }).tap()
  await pick('look')
  await see('look')
  await page.getByRole('button', { name: 'close look' }).tap()
}

/** The phone's own way back closes what is open first. */
async function goBack({ page, expect, pick }) {
  await word(page, 'mix').tap()
  await word(page, 'comp').tap()
  await word(page, 'verb').tap()
  await page.locator('.top .name').tap()
  const seen = []
  const list = page.locator('.top .list')
  const back = async () => {
    await page.goBack()
    await page.waitForTimeout(100)
    seen.push(`${await title(page)}${(await list.count()) + (await page.locator('.docked input').count()) > 0 ? ' with something open' : ''}`)
  }
  await back()
  await page.locator('.top .name').tap()
  await list.getByRole('button', { name: 'type a command' }).tap()
  await page.locator('.docked input').waitFor()
  await back()
  await back()
  expect(seen.join() === 'verb,verb,comp', `the way back goes to ${seen.join(', ')}`)
  await pick('type a command')
  await page.locator('.docked input').fill('comp ratio 99')
  await page.keyboard.press('Enter')
  const answer = page.locator('.docked .last')
  expect((await answer.innerText()).startsWith('comp: ratio ') && (await answer.isVisible()), `a ratio of 99 is answered with "${await said(page)}"`)
}

/** A keyboard takes half of the screen, a phone can lie down, and it has a notch. */
async function makeRoom({ page, expect, phone, see }, { width, height }) {
  await word(page, 'comp').tap()
  await page.locator('.in-hand .value').tap()
  await page.setViewportSize({ width, height: height - 330 })
  await nextFrame(page)
  const [field, help, hand, plot] = await Promise.all(['.docked input', '.docked .list', '.in-hand', '.plot'].map((one) => page.locator(one).boundingBox()))
  expect(Math.round(field.y + field.height) === height - 330 && hand.y + hand.height <= help.y && help.y + help.height <= field.y && plot.height >= 64, `over a keyboard at ${height - 330}, the line ends at ${field.y + field.height}, the knob in hand at ${hand.y + hand.height}, and the picture is ${plot.height}px high`)
  await page.getByRole('button', { name: 'close', exact: true }).tap()
  await page.setViewportSize({ width: height, height: width })
  await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 47, right: 47 } })
  await see('lying down')
  const isClear = await page.locator('.phone :is(button, [role="slider"]):visible').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).every(({ left, right, bottom }) => left >= 47 && right <= innerWidth - 47 && bottom <= innerHeight - 21))
  expect((await title(page)) === 'comp' && isClear, `lying down it shows "${await title(page)}", or something is under the notch`)
  await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0 } })
  await page.setViewportSize({ width, height })
}

/** Ends with nothing off that a match can set right. */
async function matchAll({ page, expect, see }) {
  await word(page, 'mix').tap()
  const off = async () => parseInt(await page.locator('.top .off').innerText())
  const before = await off()
  await page.locator('.top .main').tap()
  await page.waitForFunction(() => /^match  (set|nothing)/.test(document.querySelector('.docked [role="status"]').textContent), null, { timeout: 30000 })
  await nextFrame(page)
  expect((await off()) < before, `a match leaves ${await off()} of ${before} off`)
  await page.locator('.views').getByRole('button', { name: 'readings' }).tap()
  await see('matched')
}

/** All of it, from a song with a vocal on. */
export async function walkByThumb(here, size) {
  for (const step of [turnKnobs, goAround, goBack, makeRoom, matchAll]) {
    await step(here, size).catch((error) => here.expect(false, `${step.name}: ${error.message}`))
  }
}

/** Every pane, in every typeface on the smallest phone, and by keyboard on a tablet. */
export async function lookAround(here, { width }) {
  const { page, see, wears, pick } = here
  await goAround(here)
  if (width < 375) {
    const list = page.getByLabel('Typefaces', { exact: true })
    await pick('look')
    for (const face of await list.locator('option').allTextContents()) {
      if ((await list.count()) === 0) await pick('look')
      await list.selectOption(face)
      await wears(face)
      for (const name of ['verb', 'eq', 'mix']) {
        await word(page, name).tap()
        await see(`${name} in ${face}`)
      }
    }
    return
  }
  for (const name of ['mix', 'eq']) {
    await word(page, name).tap()
    const places = page.locator('.phone :is(button:enabled, select, [tabindex="0"]):visible')
    await places.first().focus()
    const [all, there] = [await places.count(), 1 + (await tabThrough(here, 'Tab'))]
    here.expect(there >= all, `the keyboard gets to ${there} places in ${name}, and there are ${all}`)
  }
}

/** Adds a song and a vocal to a meek that has none. */
async function addSong({ page, expect, see }, files) {
  await see('nothing yet')
  const pickers = page.locator('.new-song input[type="file"]')
  await pickers.nth(0).setInputFiles(join(files, 'original.mp3'))
  await pickers.nth(1).setInputFiles(join(files, 'inst.mp3'))
  await page.getByLabel('name', { exact: true }).fill('night-train')
  await see('a new song')
  await page.getByRole('button', { name: 'listen to it' }).tap()
  await page.locator('.your-vocal').waitFor({ timeout: 120000 })
  await page.waitForFunction(() => document.title.startsWith('night-train'))
  expect((await title(page)) === 'vocal' && (await page.locator('.path button:disabled').count()) === 5, `after a new song there is "${await title(page)}", and its blocks don't wait for a vocal`)
  await see('vocal')
  await page.locator('.your-vocal input[type="file"]').setInputFiles(join(files, 'vocal.mp3'))
  await page.locator('.steps').waitFor({ timeout: 120000 })
  await see('chain at first')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , address, files, pictures] = process.argv
  if (!pictures) throw new Error('say where meek is, which folder has the three files, and where the pictures go')
  const site = await chromeAt(address)
  const size = { width: 375, height: 812 }
  const here = await onPhone(site, { ...size, pictures })
  await addSong(here, files)
  await walkByThumb(here, size)
  const wrong = await here.leave()
  await site.close()
  console.log(wrong.length ? wrong.join('\n') : 'from an empty meek to a match, and nothing broke')
  process.exit(wrong.length ? 1 : 0)
}
