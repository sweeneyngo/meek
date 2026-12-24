// Types on the last line of the page in the new look, for page-check.mjs. Whatever can be pressed there has to be a command too.
import { isOn, nextFrame, visit } from './looks.mjs'

/** Names that make it hard: a second song, one in Japanese, one that looks like a command, and the longest there can be. */
const NAMES = ['Demo song', 'Night train (TV size)', 'スノハレ', 'theme amber', 'A very long name of a song that goes on and on until 64 letters.']

const fieldOf = (page) => page.getByRole('combobox', { name: 'Command', exact: true })
/** The browser's own lists have options too. */
const rowsOf = (page) => page.locator('.docked [role="option"]')
const isOpen = async (page) => (await fieldOf(page).count()) === 1
const typed = async (page) => ((await isOpen(page)) ? fieldOf(page).inputValue() : null)
/** What the line says aloud. After a command that was refused, that comes first. */
const said = async (page) => (await page.locator('.docked [role="status"]').textContent()).trim()
const lit = async (page) => (await page.locator('.docked [aria-selected="true"] .name').allTextContents()).join()

/** The song in the address is there, and can be played. */
const settled = (page) =>
  page.waitForFunction(() => {
    const name = decodeURIComponent(/^#\/song\/(.+)$/.exec(location.hash)?.[1] ?? 'Demo song')
    return document.querySelector('.transport') && document.title === `${name} · meek`
  })
/** Opens the line, puts this in and presses Enter. */
async function type(page, text) {
  await page.keyboard.press('/')
  await page.keyboard.insertText(text)
  await page.keyboard.press('Enter')
  if (text.startsWith('song ')) await settled(page)
}

/** Everything that a command can change, as it looks from outside. While the song plays, its clock runs on. */
const stateOf = (page) =>
  page.evaluate(() => {
    const each = (list, read) => [...document.querySelectorAll(list)].map(read).join(' ')
    const [button, clock] = [...document.querySelectorAll('.transport > *')].map((one) => one.textContent.trim())
    const { backgroundColor, fontFamily } = getComputedStyle(document.documentElement)
    return {
      choices: each('[aria-pressed="true"]', (one) => one.textContent.trim()),
      lists: each('header select', (one) => one.value),
      looks: `${backgroundColor} ${fontFamily}`,
      place: button === 'play' ? `${clock} ${each('.head', (one) => one.style.left)}` : 'on the way',
      song: `${document.title} ${location.hash}`,
    }
  })
const differs = (a, b) => Object.keys(a).filter((what) => a[what] !== b[what])

/** Two states of the page that have nothing in common. */
const RESTS = [
  { song: 'Demo song', theme: 'signal', font: 'pixel', dither: 'bayer', dots: '3', hear: 'you', music: 'on', place: ['stop', 'repeat off', 'go 3'] },
  { song: 'スノハレ', theme: 'ice', font: 'code', dither: 'noise', dots: '5', hear: 'original', music: 'off', place: ['stop', 'go 0', 'repeat chorus.1'] },
]
/** Takes the page back to one of them after a command: the choice it made, or the place in the song. A new song has a new place. */
async function rest(page, { place, ...choices }, verb) {
  const choice = verb in choices ? [`${verb} ${choices[verb]}`] : []
  for (const text of [...choice, ...(choice.length === 0 || verb === 'song' ? place : [])]) await type(page, text)
}
async function restAll(page, to) {
  for (const verb of Object.keys(to)) await rest(page, to, verb)
}

/* ---------- the visits ---------- */
/** Every button, both pictures, the first and the last of each list, and every key. */
async function thingsToPress(page) {
  const buttons = page.locator('button:not(.last):visible')
  const names = await buttons.allTextContents()
  const lists = ['Song', 'Theme', 'Typefaces'].map(async (label) => {
    const list = page.getByLabel(label, { exact: true })
    const all = await list.locator('option').allTextContents()
    return [all[0], all.at(-1)].map((choice) => ({ name: `${label} ${choice}`, press: () => list.selectOption(choice) }))
  })
  const pressAt = async (picture, along) => {
    const { x, y, width, height } = await page.locator(picture).boundingBox()
    await page.mouse.click(x + width * along, y + height / 2)
  }
  return [
    ...names.map((name, i) => ({ name: `the button "${name.trim()}"`, press: () => buttons.nth(i).click() })),
    ...['.wave', '.plot'].flatMap((picture) => [0.2, 0.9999].map((along) => ({ name: `${picture} at ${along}`, press: () => pressAt(picture, along) }))),
    ...(await Promise.all(lists)).flat(),
    ...[' ', 'a', 'v', 'ArrowLeft', 'ArrowRight'].map((key) => ({ name: `the key "${key}"`, press: () => page.keyboard.press(key) })),
  ]
}

/** Presses everything, reads the line that leaves, and types that line. The page has to end up the same both times. */
async function typeEverything({ page, expect }) {
  const [all, works, opens] = [await thingsToPress(page), new Set(), new Set()]
  for (const to of RESTS) {
    await restAll(page, to)
    const before = await stateOf(page)
    for (const { name, press } of all) {
      await press()
      if (await isOpen(page)) {
        opens.add(name)
        await page.keyboard.press('Escape')
        continue
      }
      await settled(page)
      const [line, pressed] = [await said(page), await stateOf(page)]
      const verb = line.split(' ', 1)[0]
      if (differs(before, pressed).length > 0) works.add(name)
      await rest(page, to, verb)
      expect(differs(before, await stateOf(page)).length === 0, `${name} says "${line}", and changes more than that: its ${differs(before, await stateOf(page)).join(' and ')}`)
      await type(page, line)
      const other = differs(pressed, await stateOf(page))
      expect(other.length === 0, `typing "${line}" is not the same as ${name}: another ${other.join(' and ')}`)
      expect((await said(page)) === line, `typing "${line}" says "${await said(page)}"`)
      await rest(page, to, verb)
    }
  }
  const idle = all.map(({ name }) => name).filter((name) => !works.has(name) && !opens.has(name))
  expect(all.length > 30 && idle.length === 0, `of ${all.length} things to press, these do nothing: ${idle.join(', ')}`)
  expect([...opens].every((name) => /"(t theme|f font|\/ command)"/.test(name)), `the line opens for ${[...opens].join(', ')}`)
}

/** What is refused changes nothing and says what works, and that does work. */
async function refuse({ page, expect, look }) {
  await restAll(page, RESTS[0])
  const before = await stateOf(page)
  const fromLists = ['theme beige', 'font comic', 'dither waves', 'dots 9', 'hear them', 'music loud', 'repeat solo', 'song nothing like it']
  for (const text of [...fromLists, 'go 99:00', 'go home', 'play it again', 'open sesame']) {
    const verb = text.split(' ', 1)[0]
    await page.keyboard.press('/')
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    const [answer, start] = [await said(page), `refused, ${verb === 'open' ? 'commands' : verb}: `]
    expect(answer.startsWith(start) && answer.length > start.length, `"${text}" is answered with "${answer}"`)
    expect((await page.locator('.docked .mark').textContent()) === '!', `"${text}" is refused, and nothing marks it`)
    expect(differs(before, await stateOf(page)).length === 0, `"${text}" is refused, and still changes something`)
    await look(`"${text}"`)
    if (!fromLists.includes(text)) continue
    const works = `${verb} ${answer.slice(start.length).split(', ').at(-1)}`
    await type(page, works)
    expect((await said(page)) === works, `"${text}" is answered with "${works}", and that says "${await said(page)}"`)
    await rest(page, RESTS[0], verb)
  }
}

/** The list opens over the page, a look is tried on while it is lit, and the focus comes back to where it was. */
async function useTheList({ page, expect, look }) {
  await restAll(page, RESTS[0])
  const ground = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  const focus = () => page.evaluate(() => document.activeElement.className)
  const first = await ground()
  await type(page, 'open sesame')
  const all = (await said(page)).split(', ').length - 1
  await page.locator('.wave').focus()
  await page.keyboard.press('/')
  expect((await typed(page)) === '' && (await focus()) !== 'wave', '/ does not open the line')
  const [list, line] = [await page.locator('.docked .list').boundingBox(), await page.locator('.docked').boundingBox()]
  expect(list.y >= 0 && list.y + list.height <= line.y + 1, `the list goes from ${list.y} to ${list.y + list.height}, and the line starts at ${line.y}`)
  expect((await rowsOf(page).count()) === all && (await lit(page)) === '', `an empty line lists ${await rowsOf(page).count()} of ${all} commands and lights "${await lit(page)}"`)
  await look('an open line')
  await page.keyboard.press('Backspace')
  expect(!(await isOpen(page)) && (await focus()) === 'wave', `after a backspace on the empty line, the focus is on "${await focus()}"`)

  await page.keyboard.press('t')
  expect((await typed(page)) === 'theme ' && (await lit(page)) === 'theme signal', `t opens "${await typed(page)}" at "${await lit(page)}"`)
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowDown')
  await nextFrame(page)
  const name = await lit(page)
  expect((await ground()) !== first, `"${name}" is lit, and the page doesn't show it`)
  const isSeen = await page.locator('.docked [aria-selected="true"]').evaluate((row) => {
    const [own, around] = [row.getBoundingClientRect(), row.parentElement.getBoundingClientRect()]
    return own.top >= around.top && own.bottom <= around.bottom
  })
  expect(isSeen, `"${name}" is lit, and out of sight in the list`)
  await look(name)
  await page.keyboard.press('Escape')
  expect(!(await isOpen(page)) && (await ground()) === first && (await focus()) === 'wave', `after Esc, "${name}" is still on the page, or the focus isn't back`)
  await page.reload({ waitUntil: 'networkidle' })
  expect((await ground()) === first, `"${name}" was only tried on, and is there after a reload`)
}

/** Tab fills in, a row can be pressed, and a press beside the line counts, although what was tried on comes off with it. */
async function goInAndOut({ page, expect }) {
  const font = () => page.evaluate(() => getComputedStyle(document.documentElement).fontFamily)
  const own = await font()
  await page.keyboard.press('/')
  for (const [letters, filled] of [['dith', 'dither '], ['NOI', 'dither noise']]) {
    await page.keyboard.type(letters)
    await page.keyboard.press('Tab')
    expect((await typed(page)) === filled, `after "${letters}", Tab makes it "${await typed(page)}"`)
  }
  await page.keyboard.press('Tab')
  await fieldOf(page).waitFor({ state: 'detached', timeout: 2000 }).catch(() => expect(false, 'the line stays open when the keyboard leaves it'))

  // This one is so wide that the 5 slides away from under the mouse when it comes off too early.
  await page.keyboard.press('f')
  await page.keyboard.type('sharp')
  await page.evaluate(() => document.fonts.ready)
  await nextFrame(page)
  expect((await font()) !== own, 'a typeface is lit, and the page doesn’t show it')
  const five = page.getByRole('button', { name: '5', exact: true })
  await five.click({ delay: 100 })
  expect((await isOn(five)) && (await said(page)) === 'dots 5', `a press beside the open line says "${await said(page)}"`)
  expect(!(await isOpen(page)) && (await font()) === own, 'after a press beside the line it is still open, or the typeface that was only tried on stays')

  await page.locator('.docked .last').click()
  await page.keyboard.press('Escape')
  await page.keyboard.press(' ')
  expect((await said(page)) === 'play', `after a click on the line and Esc, the space bar says "${await said(page)}"`)
  await type(page, 'stop')

  await page.locator('.docked .last').click()
  await rowsOf(page).filter({ hasText: 'dither <name>' }).click()
  await rowsOf(page).filter({ hasText: 'dither bayer' }).click()
  expect((await said(page)) === 'dither bayer', `a press on a row says "${await said(page)}"`)
}

/** Japanese is typed a word at a time, and the Enter at the end of a word is for the word. */
async function typeJapanese({ page, expect }) {
  const keyboard = await page.context().newCDPSession(page)
  await page.keyboard.press('/')
  await page.keyboard.insertText('song ')
  await keyboard.send('Input.imeSetComposition', { text: 'すのはれ', selectionStart: 4, selectionEnd: 4 })
  for (const key of ['ArrowDown', 'Enter']) await page.keyboard.press(key)
  expect((await typed(page)) === 'song すのはれ', `an Enter that ends a Japanese word leaves "${await typed(page)}"`)
  await keyboard.send('Input.insertText', { text: 'スノハレ' })
  await page.keyboard.press('Enter')
  await settled(page)
  expect((await said(page)) === 'song スノハレ', `after a Japanese word, Enter says "${await said(page)}"`)
  for (const [text, line] of [['ＳＯＮＧ　ｄｅｍｏ', 'song Demo song'], ['ｓｏｎｇ　ﾉﾊﾚ', 'song スノハレ'], ['song theme amber', 'song theme amber'], ['ｓｏｎｇ　スノハレ', 'song スノハレ'], [`song ${NAMES.at(-1)}`, `song ${NAMES.at(-1)}`]]) {
    await type(page, text)
    expect((await said(page)) === line, `"${text}" says "${await said(page)}"`)
  }
}

/** While a song is still on its way, what needs one says so, and the rest works. */
async function typeTooEarly({ page, expect, look }, hold) {
  const letGo = hold()
  await page.keyboard.press('/')
  await page.keyboard.insertText('song Demo song')
  await page.keyboard.press('Enter')
  await page.locator('.transport').waitFor({ state: 'detached' })
  await type(page, 'play')
  expect((await said(page)) === 'refused, play: wait for the song to load', `while a song loads, play says "${await said(page)}"`)
  await type(page, 'theme amber')
  expect((await said(page)) === 'theme amber', `while a song loads, a theme says "${await said(page)}"`)
  await look('while a song loads')
  letGo()
  await settled(page)
  await type(page, 'play')
  expect((await page.getByRole('button', { name: 'stop', exact: true }).count()) === 1, 'once it is there, play does not start it')
  await type(page, 'stop')
}

/** The way to today's page is a command like any other. */
async function goToToday({ page, expect }) {
  const link = page.getByRole('link', { name: 'today’s page' })
  const to = await link.evaluate((one) => one.href)
  for (const leave of [() => type(page, 'today'), () => link.click()]) {
    const back = page.url()
    await leave()
    await page.waitForURL(to, { timeout: 5000 }).catch(() => expect(false, `the way to today's page ends at ${page.url()}, not at ${to}`))
    // Not until the network is quiet: that page may still be loading core, and Chrome never says that it stopped.
    await page.goto(back)
    await settled(page)
  }
}

/** One visit that does all of it, with a song's file that can be held back. */
export async function typeOn(site, { width, height, song }) {
  let held = Promise.resolve()
  const hold = () => {
    let letGo
    held = new Promise((ready) => (letGo = ready))
    return letGo
  }
  const before = async (page) => {
    await page.route('**/demo/songs.json', (route) => route.fulfill({ json: { songs: NAMES.map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })), house: 0 } }))
    await page.route('**/demo/song.json', async (route) => {
      const name = decodeURIComponent(/#\/song\/(.+)$/.exec(page.url())?.[1] ?? 'Demo song')
      await held
      await route.fulfill({ json: { ...song, name } })
    })
  }
  const here = await visit(site, { path: 'new.html', width, height, before })
  for (const step of [typeEverything, refuse, useTheList, goInAndOut, typeJapanese, typeTooEarly, goToToday]) {
    await step(here, hold).catch((error) => here.expect(false, `${step.name}: ${error.message}`))
  }
  return here
}
