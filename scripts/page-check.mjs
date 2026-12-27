// Opens the page in Chrome, plays the song, presses everything, types all of it too, and says what broke. Keeps pictures of it.
//   node scripts/page-check.mjs <folder with the built site> <folder for pictures>
// Needs Chrome, and the demo song in the built site.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openSite } from './chrome.mjs'
import { isOn, nextFrame, tabThrough, takeSteps, visit } from './looks.mjs'
import { PHONES, lookAround, onPhone, walkByThumb } from './thumb.mjs'
import { typeOn } from './typing.mjs'

const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

const WIDTHS = [1440, 1080]
/** The open block has a picture too. */
const CLOSE_UP = '[data-pane="close up"] .plot'
const site = { ...(await openSite(built)), failed: pictures }
const song = JSON.parse(readFileSync(join(built, 'demo/song.json'), 'utf8'))
/** Opens the page with something else in the song's file. */
const withSong = (width, answer) => {
  const before = (page) => page.route('**/demo/song.json', (route) => route.fulfill(answer))
  return width < 1080 ? onPhone(site, { width, height: 568, before }) : visit(site, { width, before })
}

/** The clock in the header, in seconds. */
const clockOf = async (page) => {
  const [, minutes, seconds] = /(\d+):(\d+\.\d)/.exec(await page.locator('.transport').innerText()) ?? []
  return Number(minutes) * 60 + Number(seconds)
}
/** Presses the space bar and waits until the clock runs, which it only does with sound. */
async function start({ page, expect }, what) {
  const from = (await clockOf(page)).toFixed(1).padStart(4, '0')
  await page.keyboard.press(' ')
  const runs = page.waitForFunction((was) => /\d\.\d/.test(document.querySelector('.transport').innerText) && !document.querySelector('.transport').innerText.includes(`:${was}`), from, { timeout: 10000 })
  // This was red once on GitHub and never here, so it says which of the steps from the key to the sound is missing.
  await runs.catch(async () => {
    const [said, sound, focus] = await page.evaluate(() => [document.querySelector('.docked .last').innerText, window.sounding ? `${window.sounding.state} at ${window.sounding.currentTime} s` : 'never asked for', document.activeElement.tagName])
    const shown = (await page.locator('.transport').innerText()).replace(/\s+/g, ' ')
    expect(false, `${what} doesn't play from ${from} s: the header says "${shown}", the last line "${said}", the sound is ${sound}, and the keyboard is on ${focus}`)
  })
}
/** Where a picture is, once it has been scrolled to. */
async function boxOf(page, picture) {
  const found = page.locator(picture)
  await found.evaluate((one) => one.scrollIntoView({ block: 'center' }))
  return found.boundingBox()
}
/** Presses in the middle of a picture, and drags out over its right edge a little at a time. */
async function dragOut(page, picture, pause = 0) {
  const { x, y, width, height } = await boxOf(page, picture)
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(x + width * (0.5 + i / 10), y + height / 2)
    await page.waitForTimeout(pause)
  }
  await page.mouse.up()
}
/** Presses in a picture, this far along it. */
async function pressAt(page, picture, along) {
  const { x, y, width, height } = await boxOf(page, picture)
  await page.mouse.click(x + width * along, y + height / 2)
}
const near = (a, b, room = 0.3) => Math.abs(a - b) <= room
/** How far along a picture its playhead stands. */
async function headIn(page, picture) {
  const [box, head] = await Promise.all([page.locator(picture).boundingBox(), page.locator(`${picture} .head`).boundingBox()])
  return (head.x - box.x) / box.width
}

/* ---------- the visits ---------- */
/** The numbers behind the words and the sound come down one line, so the sound is only asked for once the numbers are in. */
async function wordsFirst({ page, expect }) {
  const inOrder = await page.evaluate(() => {
    const files = performance.getEntriesByType('resource')
    const numbers = files.find(({ name }) => name.endsWith('/demo/rig.bin'))
    const sound = files.filter(({ name }) => name.endsWith('.mp3'))
    return sound.length === 3 && sound.every(({ startTime }) => startTime >= numbers?.responseEnd)
  })
  expect(inOrder, 'the sound is not asked for after the numbers behind the words')
}
async function play(here) {
  const { page, expect } = here
  const button = (name) => page.getByRole('button', { name, exact: true })
  const opened = await clockOf(page)
  expect(near(opened, song.phrases[0][0] - 0.5), `it opens at ${opened} s, and the first line is at ${song.phrases[0][0]} s`)
  await start(here, 'the song')
  expect((await button('stop').count()) === 1, 'the button does not say stop while the song plays')
  await page.waitForTimeout(500)
  const before = await clockOf(page)
  await page.keyboard.press('a')
  expect(await isOn(button('original')), 'a does not switch to the original')
  await page.waitForTimeout(300)
  const after = await clockOf(page)
  expect(after > before && after < before + 2, `switching to the original went from ${before} s to ${after} s`)
  await button('you').click()
  expect(await isOn(button('you')), 'you can’t switch back to your own voice')
  await page.keyboard.press('v')
  expect(await isOn(button('off')), 'v does not take the music away')
  await button('on').click()
  await page.keyboard.press(' ')
  await button('play').waitFor()
  const stopped = await clockOf(page)
  await page.waitForTimeout(300)
  expect((await clockOf(page)) === stopped, 'the clock goes on after a stop')
}

async function goAnywhere(here) {
  const { page, expect } = here
  await pressAt(page, '.wave', 0.5)
  expect(near(await clockOf(page), song.duration / 2), `a press in the middle of the song goes to ${await clockOf(page)} s`)
  expect(near(await headIn(page, '.wave'), 0.5, 0.01), 'the playhead is not where the song is')
  await page.keyboard.press('ArrowLeft')
  expect(near(await clockOf(page), song.duration / 2 - 5), 'the left arrow does not go back 5 seconds')
  await page.keyboard.press('ArrowRight')
  expect(near(await clockOf(page), song.duration / 2), 'the right arrow does not go on 5 seconds')
  // The first part with singing in it, and what the close-up shows of it.
  const [from, to] = song.sections.find(([start, end]) => song.phrases[0][1] > start && song.phrases[0][1] < end)
  await pressAt(page, '.wave', (from + to) / 2 / song.duration)
  await pressAt(page, CLOSE_UP, 0.25)
  expect(near(await clockOf(page), from + (to - from) / 4), `a press in the close-up of ${from} to ${to} s goes to ${await clockOf(page)} s`)
  expect(near(await headIn(page, CLOSE_UP), 0.25, 0.01), 'the playhead in the close-up is not where the song is')
  // While it plays, the song goes on by itself between two moves of the mouse. The sound takes 60 ms to start.
  await start(here, 'after a press, the song')
  await dragOut(page, CLOSE_UP, 150)
  await page.keyboard.press(' ')
  expect((await clockOf(page)) < to + 1, `a drag over the edge of ${from} to ${to} s runs on to ${await clockOf(page)} s while the song plays`)
}

async function repeatPart({ page, expect }) {
  const parts = page.locator('.song .parts button')
  const at = song.sections.findIndex(([start]) => start > song.phrases[0][0])
  const [from, to] = song.sections[at]
  await pressAt(page, '.wave', 0.99)
  await parts.nth(at).click()
  expect(await isOn(parts.nth(at)), 'a part that was pressed is not marked')
  expect(near(await clockOf(page), from), `the part at ${from} s starts at ${await clockOf(page)} s`)
  await dragOut(page, CLOSE_UP)
  const dragged = await clockOf(page)
  expect(dragged > to - 1 && dragged < to && (await isOn(parts.nth(at))), `a drag over the edge of the part from ${from} to ${to} s ends at ${dragged} s`)
  await pressAt(page, '.wave', (to - 0.4) / song.duration)
  await page.keyboard.press(' ')
  await page.waitForFunction((end) => Number(/:(\d+\.\d)/.exec(document.querySelector('.transport').innerText)?.[1]) < end - 1, to % 60, { timeout: 5000 }).catch(() => expect(false, 'the part does not start again at its end'))
  expect((await clockOf(page)) >= from, `the part from ${from} s goes round to ${await clockOf(page)} s`)
  await page.keyboard.press(' ')
  await parts.nth(at).click()
  expect(!(await isOn(parts.nth(at))), 'a part can’t be let go')
  const quiet = song.sections.findIndex(([start, end]) => !song.phrases.some(([first, last]) => Math.min(last, end) - Math.max(first, start) > 0.5))
  await parts.nth(quiet).click()
  const [shown, name] = [await page.locator('[data-pane="close up"] .bar option:checked').textContent(), await parts.nth(quiet).textContent()]
  expect(shown.trim() === `close up: ${name.trim()}`, `while the ${name.trim()} repeats, it shows "${shown.trim()}"`)
  await parts.nth(quiet).click()
}

async function wearEverything({ page, expect, look, wears }) {
  const seen = () => page.evaluate(() => [...document.querySelectorAll('canvas')].map((one) => one.toDataURL()).join())
  await page.getByRole('button', { name: 'look', exact: true }).click()
  await look('the look')
  for (const name of ['theme', 'typefaces']) {
    const [all, different] = [await page.getByRole('group', { name, exact: true }).getByRole('button').all(), new Set()]
    for (const tile of all) {
      const choice = await tile.innerText()
      await tile.click()
      await wears(choice)
      await nextFrame(page)
      await look(choice)
      different.add(name === 'theme' ? await seen() : await page.evaluate(() => getComputedStyle(document.querySelector('header')).font + getComputedStyle(document.querySelector('.bar')).font))
    }
    expect(all.length > 1 && different.size === all.length, `${name}: ${all.length} to choose from, but ${different.size} look different`)
  }
  for (const label of ['dither', 'dot size']) {
    const [all, different] = [await page.getByRole('group', { name: label }).getByRole('button').all(), new Set()]
    for (const button of all) {
      await button.click()
      await nextFrame(page)
      different.add(await seen())
    }
    expect(all.length > 1 && different.size === all.length, `${label}: ${all.length} to choose from, but ${different.size} look different`)
  }
}

/** All of it is still there after a reload, and the keys work on after a list was used. */
async function comeBack(here) {
  const { page, expect } = here
  const state = () => page.evaluate(() => [...document.querySelectorAll('.toolbar, [data-pane="color"], [data-pane="type"]')].flatMap((one) => [...one.querySelectorAll('[aria-pressed="true"]')]).map((one) => one.textContent.trim()).join())
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('amber').click()
  await button('lines').click()
  const before = await state()
  await page.reload({ waitUntil: 'networkidle' })
  expect((await page.locator('[data-pane="color"]').count()) === 0, 'after a reload the look is still open, and not what you were at')
  await button('look').click()
  await page.locator('[data-pane="type"]').waitFor()
  expect(before.includes('amber') && (await state()) === before, `after a reload it is ${await state()}, and it was ${before}`)
  // After a pick with the mouse, the keys are for the song again.
  const songs = page.getByLabel('Song', { exact: true })
  const { x, y } = await songs.boundingBox()
  await page.mouse.click(x + 5, y + 5)
  await page.keyboard.press('Escape')
  await songs.selectOption(song.name)
  await page.keyboard.press('a')
  expect(await isOn(button('original')), 'after a pick from a list, a doesn’t switch voices')
  await button('ice').click()
  await start(here, 'after a pick from a list and a tile, the song')
  await page.keyboard.press(' ')
  expect(await isOn(button('ice')), 'the space bar presses a tile')
  await button('look').click()
}

/** A layout with an edge dragged by mouse and by key, and a pane turned into another one. */
async function arrange({ page, expect }) {
  const panes = () => page.locator('[data-pane]').evaluateAll((all) => all.map((one) => [one.dataset.pane, Math.round(one.getBoundingClientRect().width), Math.round(one.getBoundingClientRect().height)].join(' ')).join(', '))
  await page.keyboard.press('3')
  const edge = page.locator('.edge.across').first()
  const first = await panes()
  const { x, y, width, height } = await edge.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width / 2 + 60, y + height / 2, { steps: 3 })
  await page.mouse.up()
  const dragged = await panes()
  await edge.focus()
  await page.keyboard.press('ArrowRight')
  const pushed = await panes()
  expect(new Set([first, dragged, pushed]).size === 3, `an edge doesn’t move by mouse and by key: ${first} | ${dragged} | ${pushed}`)
  await page.locator('[data-pane="against the original"] .bar select').selectOption('console')
  const turned = await panes()
  expect(turned.includes('console') && !turned.includes('against'), `a pane that is turned into the console leaves ${turned}`)
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-pane="block"]').waitFor()
  expect((await panes()) === turned, `after a reload the panes are ${await panes()}, and they were ${turned}`)
  await page.keyboard.press('1')
}

async function goByKeyboard(here) {
  const { page, expect } = here
  const places = page.locator('button:visible, select:visible, a:visible, [tabindex="0"]:visible')
  const all = await places.count()
  await places.first().focus()
  const there = 1 + (await tabThrough(here, 'Tab'))
  expect(there >= all, `the keyboard gets to ${there} places, and there are ${all}`)
}

async function walk(width) {
  const here = await visit(site, { width })
  await here.look('at first')
  here.expect((await here.page.title()) === `${song.name} · meek`, `the tab says "${await here.page.title()}"`)
  await takeSteps(here, [wordsFirst, play])
  await here.page.screenshot({ path: join(pictures, `new-${width}.png`), fullPage: true })
  await takeSteps(here, [goAnywhere, repeatPart, wearEverything, comeBack, arrange, goByKeyboard])
  return here.leave()
}

/** All of it by thumb on a phone, and a look at every pane on a smaller and a larger one. */
async function carry([width, height]) {
  const here = await onPhone(site, { width, height, ...(width === 375 && { pictures }) })
  if (width === 375) await walkByThumb(here, { width, height })
  else await takeSteps(here, [lookAround], { width })
  return here.leave()
}
async function playOnPhone({ page, expect }, what) {
  const clock = page.locator('.deck .clock')
  const from = await clock.innerText()
  await page.locator('.deck').getByRole('button', { name: 'play' }).tap()
  await page.waitForFunction((was) => /\d\.\d/.test(document.querySelector('.deck .clock').innerText) && document.querySelector('.deck .clock').innerText !== was, from, { timeout: 10000 }).catch(() => expect(false, `${what} doesn't play from ${from} on a phone`))
}

/** What other songs are like: a long name, many parts, no parts, no vocal yet, and one that can't be read. */
async function openOthers(width) {
  const long = { ...song, name: 'A very long name of a song that goes on and on until 64 letters.', sections: Array.from({ length: 24 }, (_, i) => [i * 3, (i + 1) * 3, i % 2 ? 'Pre-Chorus' : 'Verse', null]) }
  const bare = { ...song, sections: [] }
  const unsung = { ...song, envelope: { ...song.envelope, yours: null }, audio: { ...song.audio, vocal: { available: false, offset: 0 } }, check: null, rig: false }
  const found = []
  for (const [name, json] of Object.entries({ long, bare, unsung })) {
    const here = await withSong(width, { json })
    await here.look(name)
    here.expect((await here.page.getByText('Your vocal isn’t in this song yet').count()) === (name === 'unsung' ? 1 : 0), `${name}: the word about a missing vocal is wrong`)
    await takeSteps(here, [width < 1080 ? playOnPhone : start], name)
    found.push(...(await here.leave()))
  }
  const broken = await withSong(width, { status: 500, json: { error: 'its file is damaged' } })
  broken.expect((await broken.page.getByRole('alert').innerText()) === '! its file is damaged', 'a song that can’t be read doesn’t say why')
  await broken.look('a broken song')
  return [...found, ...(await broken.leave()).filter((what) => !what.includes('500'))]
}

/** A drag a pixel at a time goes one way and is one step, also with Shift let go halfway. And a pressed frequency takes another one typed over it. */
async function turnByHand({ page, expect }) {
  await page.getByRole('button', { name: /^open comp,/ }).click()
  const knob = page.getByRole('slider', { name: 'comp ratio', exact: true })
  const reads = async () => Number.parseFloat(await knob.getAttribute('aria-valuetext'))
  const { x, y, width, height } = await knob.boundingBox()
  const [from, seen] = [await reads(), []]
  await page.keyboard.down('Shift')
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 60; i++) {
    if (i === 30) await page.keyboard.up('Shift')
    await page.mouse.move(x + width / 2 + i, y + height / 2)
    seen.push(await reads())
  }
  await page.mouse.up()
  expect(seen.at(-1) > from && seen.every((now, i) => now >= (seen[i - 1] ?? from)), `a drag to the right from ${from} reads ${seen.join(' ')}`)
  await page.keyboard.press('u')
  expect((await reads()) === from, `one undo after a drag leaves ${await reads()}, and it was ${from}`)
  await page.getByRole('button', { name: /^open eq,/ }).click()
  const frequency = page.getByRole('slider', { name: 'band 1 frequency' })
  await frequency.click()
  await page.keyboard.type('800')
  await page.keyboard.press('Enter')
  expect((await frequency.getAttribute('aria-valuetext')) === '800 Hz', `800 typed over a pressed frequency leaves ${await frequency.getAttribute('aria-valuetext')}`)
}
async function turnAt(width) {
  const here = await visit(site, { width })
  await takeSteps(here, [turnByHand])
  return here.leave()
}

/** The page was at new.html once, and links to a song there still get to it. */
async function followAnOldLink() {
  const here = await visit(site, { width: 1440 })
  const to = `#/song/${encodeURIComponent(song.name)}`
  await here.page.goto(`${site.address}new.html${to}`, { waitUntil: 'commit' })
  await here.page.waitForURL(site.address + to, { timeout: 10000 }).catch(() => here.expect(false, `an old link ends at ${here.page.url()}`))
  await here.page.getByRole('button', { name: 'play', exact: true }).waitFor({ timeout: 10000 }).catch(() => here.expect(false, 'an old link opens no song'))
  return here.leave()
}

/** Everything again on the last line. */
async function typeAt(width, height) {
  const here = await typeOn(site, { width, height, song })
  await takeSteps(here, [goByKeyboard])
  await here.page.keyboard.press('/')
  await here.page.keyboard.insertText('song ')
  await here.look('a list of songs')
  await here.page.screenshot({ path: join(pictures, `line-${width}.png`) })
  // Chrome says by itself that one song could not be read at first.
  return (await here.leave()).filter((what) => !what.includes('status of 500'))
}

/**
 * The next visit starts when one of the `atOnce` before it is over. All at once they were 14 pages, and each listens to
 * the vocal and draws at the same time: on the four cores of GitHub a press then took longer than the 8 seconds it has.
 */
async function inTurn(visits, atOnce) {
  const [waiting, found] = [[...visits], []]
  const goOn = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) found.push(...(await next()))
  }
  await Promise.all(Array.from({ length: atOnce }, goOn))
  return found
}

// The one that types takes as long as all the others together, so it goes first.
const wrong = await inTurn([() => typeAt(1080, 640), ...PHONES.map((size) => () => carry(size)), ...WIDTHS.map((width) => () => walk(width)), () => openOthers(1440), () => openOthers(320), () => turnAt(1440), followAnOldLink], 4)
await site.close()
console.log(wrong.length ? [...new Set(wrong)].join('\n') : `nothing broke at ${[...WIDTHS, ...PHONES.map(([width]) => width)].join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
