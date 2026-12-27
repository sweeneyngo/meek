// The page on a phone, with real touches: for page-check.mjs, and by itself from an empty meek to a saved song.
//   pnpm -C ui build && node scripts/thumb.mjs ui/dist ui/public/demo <folder for pictures>
// There the demo song stands in for what meek would hear, which takes no ffmpeg. With a meek of its own, it hears it itself:
//   MEEK_HOME=$(mktemp -d) target/release/meek serve --port 7979
//   node scripts/thumb.mjs http://127.0.0.1:7979/ ui/public/demo <folder for pictures>
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromeAt, openSite } from './chrome.mjs'
import { nextFrame, tabThrough, takeSteps, visit } from './looks.mjs'

/** The first is a phone, the second the smallest one that is sold, and the third a tablet. */
export const PHONES = [[375, 812], [320, 568], [820, 1180]]

/** Meek listens to the vocal before there is a chain. That is its work and not a press, and on a busy machine it takes longer than one may. */
const LISTENS = { timeout: 60000 }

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

/**
 * A thumb on something, until the page has had the press. Chrome can say that the thumb is up before it says that
 * something was pressed, and whatever comes next would be there in between. It is pressed once: a press that never
 * reaches the page is a fault, here and not at the step after it.
 */
async function tap(one) {
  const page = one.page()
  const before = await page.evaluate(() => notes.clicks)
  await one.tap()
  await page.waitForFunction((was) => notes.clicks > was, before).catch(() => {
    throw new Error(`a press on ${one} never reached the page`)
  })
  await nextFrame(page)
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
export async function onPhone(site, { width, height, path = '', before, pictures }) {
  const here = await visit(site, { path, width, height, before, isPhone: true })
  const { page, expect, look } = here
  // Whatever isn't there by then won't come.
  page.setDefaultTimeout(8000)
  await page.locator('.middle .note[role="status"]').waitFor({ state: 'detached', ...LISTENS }).catch(() => expect(false, 'meek still listens to the vocal after a minute'))
  const see = async (name) => {
    await look(name)
    for (const what of await page.evaluate(forThumbs)) expect(false, `${name}: ${what}`)
    if (pictures) await page.screenshot({ path: join(pictures, `phone-${width}-${name.replaceAll(' ', '-')}.png`) })
  }
  /** Something from the list under the title. */
  const pick = async (name) => {
    await tap(page.locator('.top button.name'))
    await tap(page.locator('.top .list').getByRole('button', { name, exact: true }))
  }
  return { ...here, ...(await fingerOn(page)), see, pick }
}

/* ---------- the steps ---------- */
/** From the chain to a block, and its knobs under a thumb. */
async function turnKnobs({ page, expect, drag, see }) {
  await tap(page.locator('.steps .open', { hasText: 'comp' }))
  expect((await title(page)) === 'comp', `a press on a row of the chain opens "${await title(page)}"`)
  await see('comp')
  const [ratio, first] = [knob(page, 'ratio'), await reads(page, 'ratio')]
  await tap(ratio)
  expect((await reads(page, 'ratio')) === first, 'a press on a knob turns it')
  const [over, under] = [await page.locator('.in-hand .number').boundingBox(), await ratio.boundingBox()]
  expect((await page.locator('.in-hand').innerText()).includes(first) && over.y + over.height <= under.y, `a knob in hand doesn't show its ${first} above the thumb`)
  await drag(ratio, 0, -90)
  const turned = await reads(page, 'ratio')
  expect(parseFloat(turned) > parseFloat(first), `a thumb that goes up turns the ratio from ${first} to ${turned}`)
  await drag(ratio, 60, 0, 'touchCancel')
  expect((await reads(page, 'ratio')) === turned, `a call that takes the thumb away leaves ${await reads(page, 'ratio')}, and it was ${turned}`)
  // Low on its range, a hundredth of it is too little to read.
  for (let i = 0; i < 2; i++) await drag(ratio, -200, 0)
  const lowest = await reads(page, 'ratio')
  expect(lowest === '1.0:1', `a thumb all the way to the left leaves the ratio at ${lowest}`)
  await tap(page.getByRole('button', { name: 'ratio, a little more' }))
  expect(parseFloat(await reads(page, 'ratio')) > parseFloat(lowest), `one step more than ${lowest} is ${await reads(page, 'ratio')}`)
  for (let i = 0; i < 4; i++) await tap(page.locator('.beside', { hasText: 'undo' }))
  expect((await reads(page, 'ratio')) === first, `an undo for each thing a thumb did leaves ${await reads(page, 'ratio')}, and it was ${first}`)

  // The demo vocal is dry, however it was packed. What is in hand stays there once its target is taken, though others are off too.
  await tap(word(page, 'verb'))
  await nextFrame(page)
  const hand = page.locator('.in-hand')
  const [more, target, name] = [hand.getByRole('button', { name: /more$/ }), hand.locator('button.target'), await hand.locator('.label').innerText()]
  const [wish, at] = [(await target.innerText()).replace('→ ', ''), await middle(more)]
  await tap(target)
  await nextFrame(page)
  const taken = await reads(page, name)
  expect(taken === wish && (await middle(more)).join() === at.join(), `the target ${wish} leaves ${taken}, or the buttons beside it move`)
  await tap(more)
  expect(parseFloat(await reads(page, name)) > parseFloat(taken), `after its target, one step more than ${taken} is ${await reads(page, name)}, and ${await hand.locator('.label').innerText()} is in hand instead of ${name}`)
}

/** Everywhere else, by the line of the chain and by the title. A thumb on the song goes through the song, and nothing else. */
async function goAround({ page, expect, drag, see, pick }) {
  for (const name of ['eq', 'verb', 'echo', 'fader']) {
    await tap(word(page, name))
    expect((await title(page)) === name, `"${name}" in the chain opens "${await title(page)}"`)
    await see(name)
  }
  await tap(word(page, 'mix'))
  await see('chain')
  for (const name of ['readings', 'in your DAW']) {
    await tap(page.locator('.views').getByRole('button', { name }))
    await see(name)
  }
  await tap(page.locator('.deck .song'))
  await see('song')
  const clock = () => page.locator('.deck .clock').innerText()
  const before = await clock()
  await drag(page.locator('.wave'), 60, -120)
  expect((await clock()) !== before && (await page.evaluate(() => [...document.querySelectorAll('.phone, .phone *')].every((one) => one.scrollTop === 0))), `a thumb on the song goes from ${before} to ${await clock()}, or moves the page`)
  await tap(page.getByRole('button', { name: 'close song' }))
  await pick('look')
  await see('look')
  await tap(page.getByRole('button', { name: 'close look' }))
}

/** The phone's own way back closes what is open first. */
async function goBack({ page, expect, pick }) {
  await tap(word(page, 'mix'))
  await tap(word(page, 'comp'))
  await tap(word(page, 'verb'))
  await tap(page.locator('.top button.name'))
  const seen = []
  const list = page.locator('.top .list')
  const back = async () => {
    await page.goBack()
    await page.waitForTimeout(100)
    seen.push(`${await title(page)}${(await list.count()) + (await page.locator('.docked input').count()) > 0 ? ' with something open' : ''}`)
  }
  await back()
  await tap(page.locator('.top button.name'))
  await tap(list.getByRole('button', { name: 'type a command' }))
  await page.locator('.docked input').waitFor()
  await back()
  await back()
  expect(seen.join() === 'verb,verb,comp', `the way back goes to ${seen.join(', ')}`)
  // A phone loads the page again by itself when it was away for a while.
  await tap(word(page, 'verb'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.open-block').waitFor(LISTENS).catch(() => {})
  seen.push(await title(page))
  await back()
  await tap(word(page, 'mix'))
  await pick('songs')
  await tap(word(page, 'echo'))
  await back()
  expect(seen.slice(3).join() === `verb,comp,${await title(page)}` && (await page.locator('.steps').count()) === 1, `after a reload, and from the songs to a block, the way back goes to ${seen.slice(3).join(', ')}`)
}

/** The smallest phones: an answer has no line of its own there, some knobs are behind `more`, and the song is as high as it can be. */
async function goSmall({ page, expect, see, pick }, { width, height }) {
  await page.setViewportSize({ width: 320, height: 568 })
  await tap(word(page, 'eq'))
  const answer = page.locator('.docked .last')
  expect(!(await answer.isVisible()), 'the last line is there on a low screen')
  await pick('type a command')
  await page.locator('.docked input').fill('comp ratio 99')
  await page.keyboard.press('Enter')
  await nextFrame(page)
  const [{ y, height: high }, chain] = [(await answer.boundingBox()) ?? { y: Infinity, height: 0 }, await page.locator('.path').boundingBox()]
  expect((await answer.innerText()).startsWith('comp: ratio ') && y + high <= chain.y + 1, `a ratio of 99 is answered with "${await said(page)}", which ends at ${y + high}, and the chain starts at ${chain.y}`)
  await tap(word(page, 'verb'))
  expect(!(await answer.isVisible()), 'an answer is still there after the next press')

  await page.setViewportSize({ width: 320, height: 430 })
  await nextFrame(page)
  const knobs = () => page.locator('.open-block .knob .label').allInnerTexts()
  const first = await knobs()
  await tap(page.getByRole('button', { name: 'more', exact: true }))
  const [others] = [await knobs(), await see('more')]
  expect(others.length > 0 && !others.some((name) => first.includes(name)), `behind more there is ${others.join(', ')}, after ${first.join(', ')}`)
  for (const size of [{ width: 320, height: 430 }, { width: 560, height: 270 }]) {
    await page.setViewportSize(size)
    if ((await title(page)) !== 'song') await tap(page.locator('.deck .song'))
    await nextFrame(page)
    const [rows, pane] = [await page.locator('.middle .rows').boundingBox(), await page.locator('.middle').boundingBox()]
    expect(rows.height >= 88 && rows.y + rows.height <= pane.y + pane.height, `at ${size.width} by ${size.height}, ${Math.round(rows.height)}px are left for what can be done with the song`)
  }
  await page.setViewportSize({ width, height })
  await tap(page.getByRole('button', { name: 'close song' }))
}

/** A keyboard takes half of the screen, a phone can lie down, and it has a notch. */
async function makeRoom({ page, expect, phone, see }, { width, height }) {
  await tap(word(page, 'comp'))
  await tap(page.locator('.in-hand .value'))
  await page.setViewportSize({ width, height: height - 330 })
  await nextFrame(page)
  const [field, help, hand, plot] = await Promise.all(['.docked input', '.docked .list', '.in-hand', '.plot'].map((one) => page.locator(one).boundingBox()))
  expect(Math.round(field.y + field.height) === height - 330 && hand.y + hand.height <= help.y && help.y + help.height <= field.y && plot.height >= 64, `over a keyboard at ${height - 330}, the line ends at ${field.y + field.height}, the knob in hand at ${hand.y + hand.height}, and the picture is ${plot.height}px high`)
  // Lying down, a keyboard and the bars of a browser leave less than 140px.
  await page.setViewportSize({ width: height, height: width - 240 })
  await nextFrame(page)
  const [low, held, shown] = await Promise.all(['.docked input', '.in-hand', '.plot'].map((one) => page.locator(one).boundingBox()))
  expect(Math.round(low.y + low.height) === width - 240 && [held, shown].every((one) => one && one.y >= 0 && one.height >= 44 && one.y + one.height <= low.y), `lying down over a keyboard, the knob in hand is at ${JSON.stringify(held)}, the picture at ${JSON.stringify(shown)} and the line at ${JSON.stringify(low)}`)
  await tap(page.getByRole('button', { name: 'close', exact: true }))
  await page.setViewportSize({ width: height, height: width })
  await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 47, right: 47 } })
  await see('lying down')
  const isClear = await page.locator('.phone :is(button, [role="slider"]):visible').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).every(({ left, right, bottom }) => left >= 47 && right <= innerWidth - 47 && bottom <= innerHeight - 21))
  expect((await title(page)) === 'comp' && isClear, `lying down it shows "${await title(page)}", or something is under the notch`)
  await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0 } })
  await page.setViewportSize({ width, height })
}

/** Ends with nothing off that a match can set right. */
async function matchAll({ page, expect, see, pick }) {
  await tap(word(page, 'mix'))
  const off = async () => parseInt(await page.locator('.top .off').innerText())
  const before = await off()
  // Where meek can finish songs, that has the place beside the title, and match is first in the list.
  if ((await page.locator('.top .main').innerText()) === 'match') await tap(page.locator('.top .main'))
  else await pick('match')
  await page.waitForFunction(() => /^match  (set|nothing)/.test(document.querySelector('.docked [role="status"]').textContent), null, { timeout: 30000 })
  await nextFrame(page)
  expect((await off()) < before, `a match leaves ${await off()} of ${before} off`)
  await tap(page.locator('.views').getByRole('button', { name: 'readings' }))
  await see('matched')
}

/** All of it, from a song with a vocal on. */
export async function walkByThumb(here, size) {
  await takeSteps(here, [turnKnobs, goAround, goBack, goSmall, makeRoom, matchAll], size)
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
        await tap(word(page, name))
        await see(`${name} in ${face}`)
      }
    }
    return
  }
  for (const name of ['mix', 'eq']) {
    await tap(word(page, name))
    const places = page.locator('.phone :is(button:enabled, select, [tabindex="0"]):visible')
    await places.first().focus()
    const [all, there] = [await places.count(), 1 + (await tabThrough(here, 'Tab'))]
    here.expect(there >= all, `the keyboard gets to ${there} places in ${name}, and there are ${all}`)
  }
}

/** The demo song's files under the names that somebody's own would have. */
const named = (files, song) =>
  [['vocal', 'Voice Memo 14'], ['original', song], ['inst', `${song} (Off Vocal)`]].map(([file, name]) => ({ name: `${name}.mp3`, mimeType: 'audio/mpeg', buffer: readFileSync(join(files, `${file}.mp3`)) }))
/** What has your color in the form for a new song. */
const isNext = (page, text) => page.waitForFunction((text) => document.querySelector('.cover-form .main')?.textContent === text, text, LISTENS)

/** Adds a song to a meek that has none, and its vocal another day. */
async function addSong({ page, expect, see, pick }, files) {
  await see('nothing yet')
  const [, original, inst] = named(files, 'night-train')
  await page.locator('.cover-form input[type="file"]').setInputFiles([inst, original])
  await isNext(page, 'pick your voice')
  await see('a new song')
  await tap(page.getByRole('button', { name: 'sing later' }))
  await page.locator('.your-vocal').waitFor({ timeout: 120000 })
  await page.waitForFunction(() => document.title.startsWith('night-train'))
  expect((await title(page)) === 'vocal' && (await page.locator('.path button:disabled').count()) === 5, `after a new song there is "${await title(page)}", and its blocks don't wait for a vocal`)
  await see('vocal')
  // Without a vocal there is still the song to look at, and the look.
  await tap(word(page, 'mix'))
  await see('no vocal')
  await tap(page.locator('.deck .song'))
  const seen = [await title(page)]
  await tap(page.getByRole('button', { name: 'close song' }))
  await pick('look')
  seen.push(await title(page))
  await tap(page.getByRole('button', { name: 'close look' }))
  expect(seen.join() === 'song,look', `without a vocal, the song and the look open ${seen.join(' and ')}`)
  await tap(word(page, 'vocal'))
  await page.locator('.your-vocal input[type="file"]').setInputFiles(join(files, 'vocal.mp3'))
  await page.locator('.steps').waitFor({ timeout: 120000 })
  await see('chain at first')
}

/** Press finish, press save, and the song is there under its own name. A knob after that is not in it, and finish is back. */
async function finishAndSave({ page, expect, see }) {
  // Once the song is saved it has no color any more.
  const button = page.locator('.top').getByRole('button', { name: /^(finish|save|save again)$/ })
  await tap(button)
  const save = page.locator('.finished .grow')
  await save.waitFor({ timeout: 60000 })
  // What came of it is longer than the last line of a phone, and any press leaves a short one. This one plays too.
  await tap(page.getByRole('button', { name: 'hear you before' }))
  expect((await said(page)) === 'hear before' && (await page.locator('.finished .play').innerText()) !== 'play', `a press on what you were before says "${await said(page)}", or nothing plays`)
  await tap(page.locator('.finished .play'))
  await tap(page.getByRole('button', { name: 'hear your cover' }))
  await see('finished')
  await tap(page.locator('.finished .play'))
  const [file] = await Promise.all([page.waitForEvent('download'), tap(save)])
  expect(/^night-train take \d+ finished\.wav$/.test(file.suggestedFilename()) && (await file.failure()) === null, `save hands out "${file.suggestedFilename()}"`)
  await tap(word(page, 'comp'))
  expect((await button.innerText()) === 'save again', `with a saved song the button says "${await button.innerText()}"`)
  await tap(page.locator('.in-hand').getByRole('button', { name: /more$/ }))
  expect((await button.innerText()) === 'finish', `after a knob the button says "${await button.innerText()}"`)
  await tap(page.locator('.top button.name'))
  const list = await page.locator('.top .list button').allInnerTexts()
  expect(list[0] === 'match comp' && list[1] === 'match', `in a block, the list has "${list.join(', ')}"`)
  await page.keyboard.press('Escape')
  // It is the same button all along, or whoever goes by keyboard would be nowhere after it.
  await button.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.top .main')?.textContent === 'save', null, { timeout: 60000 })
  expect(await page.evaluate(() => document.activeElement === document.querySelector('.top .main')), 'finish loses the keyboard when it turns into save')
}

/** The next song in three presses: all files in one window, and finish. */
async function coverAtOnce({ page, expect, see, pick }, files) {
  await tap(word(page, 'mix'))
  await pick('songs')
  await tap(page.getByRole('button', { name: 'new song' }))
  await page.locator('.cover-form input[type="file"]').setInputFiles(named(files, 'tide'))
  await isNext(page, 'finish')
  await see('three files')
  await tap(page.locator('.cover-form .main'))
  await page.locator('.finished .grow').waitFor(LISTENS)
  // As before, any press leaves a short line.
  await tap(page.getByRole('button', { name: 'hear your cover' }))
  expect((await title(page)) === 'tide' && (await page.locator('.cover-form').count()) === 0, `after three files and finish there is "${await title(page)}"`)
  await see('finished at once')
}

/** What a meek says of files that wait, going by their names. */
function sorted(held) {
  const isOf = { you: /memo/i, 'off-vocal': /off/i, original: /^((?!memo|off).)*$/i }
  const files = [...held].map(([n, file]) => ({ n, file, is: Object.keys(isOf).find((is) => isOf[is].test(file)), by: 'sound', says: 'by its name', wrong: null, seconds: 72, outline: Array.from({ length: 1440 }, (_, i) => (i % 90 < 60 ? -8 : -40)) }))
  const missing = Object.keys(isOf).filter((is) => files.every((one) => one.is !== is))
  return { id: '1', files, says: missing.length ? 'more is missing' : 'all three are here', ask: null, missing, wrong: null, name: files.find(({ is }) => is === 'original')?.file.replace('.mp3', '') ?? null, taken: null, known: null, fps: 20, lag: 0 }
}

/** A meek with no songs that hears the demo song in whatever it gets. Finished, a song has the blocks it came with. */
async function pretend(page, files) {
  const song = { ...JSON.parse(readFileSync(join(files, 'song.json'), 'utf8')), name: 'night-train', finished: null }
  const unsung = { ...song, envelope: { ...song.envelope, yours: null }, audio: { ...song.audio, vocal: { available: false, offset: 0 } }, check: null, report: null, history: [], rig: false }
  let now = null
  const held = new Map()
  /** The files of a new song, and the song that is made of them. */
  function tray(request, n) {
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() === 'PUT') held.set(Number(n), searchParams.get('name'))
    if (request.method() !== 'POST' || !pathname.endsWith('/new')) return sorted(held)
    now = { ...(sorted(held).missing.length ? unsung : song), name: request.postDataJSON().name }
    held.clear()
    return now
  }
  await page.route('**/api/**', (route) => {
    const [, , kind, n, what, which] = new URL(route.request().url()).pathname.split('/')
    if (kind === 'new') return route.fulfill({ json: tray(route.request(), n) })
    if (what === 'check') now = { ...song, name: now.name }
    if (what === 'audio') return route.fulfill({ path: join(files, `${which}.mp3`) })
    if (what === 'rig') return route.fulfill({ path: join(files, 'rig.bin') })
    if (what === 'files') return route.fulfill({ json: { bytes: 1 } })
    if (what === 'finished') return route.fulfill({ path: join(files, 'original.mp3') })
    if (what === 'finish') return route.fulfill({ json: { id: '1', seconds: song.duration, file: 'night-train take 1 finished.wav', loud: 'as loud as the original', live: '', chain: route.request().postDataJSON().chain, says: [{ text: 'the reverb is a guess', line: 'verb' }] } })
    const isList = route.request().url().endsWith('/api/songs')
    return route.fulfill({ json: isList ? { songs: now ? [{ name: now.name, phrases: 1, checked: null, level: null, fixes: null }] : [], house: 0 } : now })
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , meek, files, pictures] = process.argv
  if (!pictures) throw new Error('say where meek or its built page is, which folder has the demo song, and where the pictures go')
  mkdirSync(pictures, { recursive: true })
  const isReal = meek.startsWith('http')
  const site = { ...(isReal ? await chromeAt(meek) : await openSite(meek)), failed: pictures }
  const size = { width: 375, height: 812 }
  const here = await onPhone(site, { ...size, pictures, ...(!isReal && { before: (page) => pretend(page, files) }) })
  await takeSteps(here, [addSong], files)
  await walkByThumb(here, size)
  // A meek that can't finish songs yet has no such button.
  if ((await here.page.locator('.top .main').innerText()) !== 'match') {
    await takeSteps(here, [finishAndSave])
    await takeSteps(here, [coverAtOnce], files)
  }
  const wrong = await here.leave()
  await site.close()
  console.log(wrong.length ? wrong.join('\n') : 'from an empty meek to a saved song, and nothing broke')
  process.exit(wrong.length ? 1 : 0)
}
