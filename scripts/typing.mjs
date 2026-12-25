// Types on the last line of the page in the new look, for page-check.mjs. Whatever can be pressed there has to be a command too.
import { differs, enter, goInAndOut, holdKeys, isOpen, isTurn, loseTheLine, rest, restAll, RESTS, said, sayAloud, settled, stateOf, type, typed, useTheList } from './line.mjs'
import { nextFrame, visit } from './looks.mjs'

/** Names that make it hard: a second song, one in Japanese, one that looks like a command, and the longest there can be. */
const NAMES = ['Demo song', 'Night train (TV size)', 'スノハレ', 'theme amber', 'A very long name of a song that goes on and on until 64 letters.']

const CLOSE_UP = '[data-pane="close up"] .plot'

/* ---------- the visits ---------- */
/** Every button, both pictures, the first and the last of each list, and every key. */
async function thingsToPress(page) {
  // A match takes a while, so it has a visit of its own. What is dragged in a picture does nothing when pressed,
  // and neither does what is already picked or open in the mixer, or the layout that is open.
  const buttons = page.locator('button:not(.last, .point, .level, .time, [data-pane="in your DAW"] [aria-pressed="true"], [data-pane="in your DAW"] [aria-current], [aria-label="layout"] [aria-pressed="true"]):visible').filter({ hasNotText: /match$|^match/ })
  const namesNow = () => buttons.evaluateAll((all) => all.map((one) => one.textContent.trim() || one.ariaLabel))
  const names = await namesNow()
  /** By its name, and which one of that name it is: meek may find something more to set meanwhile, and that adds a button. */
  const pressButton = async (name, i) => {
    const before = names.slice(0, i).filter((one) => one === name).length
    const places = (await namesNow()).flatMap((one, at) => (one === name ? [at] : []))
    await buttons.nth(places[before]).click()
  }
  const lists = ['Song', 'Theme', 'Typefaces'].map(async (label) => {
    const list = page.getByLabel(label, { exact: true })
    const all = await list.locator('option').allTextContents()
    return [all[0], all.at(-1)].map((choice) => ({ name: `${label} ${choice}`, press: () => list.selectOption(choice) }))
  })
  const pressAt = async (picture, along) => {
    // To the middle. "If needed" leaves one that shows in part where it is, under the docked line, which then takes the press.
    await page.locator(picture).evaluate((one) => one.scrollIntoView({ block: 'center' }))
    const { x, y, width, height } = await page.locator(picture).boundingBox()
    await page.mouse.click(x + width * along, y + height / 2)
  }
  // The close up makes way for the mixer, and then it is not there to be pressed.
  const drawn = (await page.locator(CLOSE_UP).count()) > 0 ? ['.wave', CLOSE_UP] : ['.wave']
  return [
    ...names.map((name, i) => ({ name: `the button "${name.trim()}"`, press: () => pressButton(name, i) })),
    ...drawn.flatMap((picture) => [0.2, 0.9999].map((along) => ({ name: `${picture} at ${along}`, press: () => pressAt(picture, along) }))),
    ...(await Promise.all(lists)).flat(),
    { name: 'the title of a pane', press: () => page.locator('[data-pane="close up"], [data-pane="in your DAW"]').locator('.bar select').first().selectOption('console') },
    // There is one layout on a narrow screen.
    ...[' ', 'a', 'v', 'ArrowLeft', 'ArrowRight', '[', ']', 'b', 'u', ...(page.viewportSize().width < 1080 ? [] : ['2', '3', '4'])].map((key) => ({ name: `the key "${key}"`, press: () => page.keyboard.press(key) })),
  ]
}

/** Presses everything, reads the line that leaves, and types that line. The page has to end up the same both times. */
async function typeEverything({ page, expect }) {
  const [all, works, opens] = [new Set(), new Set(), new Set()]
  for (const to of RESTS) {
    await restAll(page, to)
    const before = await stateOf(page)
    // Each of the two has another block open, with other things to set.
    for (const { name, press } of await thingsToPress(page)) {
      all.add(name)
      await press()
      if (await isOpen(page)) {
        opens.add(name)
        await page.keyboard.press('Escape')
        continue
      }
      await settled(page)
      const [line, pressed] = [await said(page), await stateOf(page)]
      // How far a knob is turned doesn't show from outside, so the line has to say it.
      if (differs(before, pressed).length > 0 || isTurn(line)) works.add(name)
      await rest(page, to, line)
      expect(differs(before, await stateOf(page)).length === 0, `${name} says "${line}", and changes more than that: its ${differs(before, await stateOf(page)).join(' and ')}`)
      await type(page, line)
      const other = differs(pressed, await stateOf(page))
      expect(other.length === 0, `typing "${line}" is not the same as ${name}: another ${other.join(' and ')}`)
      expect((await said(page)) === line, `typing "${line}" says "${await said(page)}"`)
      await rest(page, to, line)
    }
  }
  const idle = [...all].filter((name) => !works.has(name) && !opens.has(name))
  expect(all.size > 40 && idle.length === 0, `of ${all.size} things to press, these do nothing: ${idle.join(', ')}`)
  expect([...opens].every((name) => /"(t theme|\/ command|off|[+-]?[\d.]+( ?(dB|k?Hz|ms|s|%)|:1))"/.test(name)), `the line opens for ${[...opens].join(', ')}`)
}

/** A match brings the readings closer, can be stopped, and is one step back. */
async function matchAll({ page, expect, look }) {
  await restAll(page, RESTS[0])
  const heard = () => page.evaluate(() => [...document.querySelectorAll('.block .value, [data-pane="against the original"] .row')].map((one) => one.textContent).join(' '))
  const off = () => page.locator('.readings .row.fix').count()
  const button = page.locator('.toolbar .match')
  const [before, wasOff] = [await heard(), await off()]
  await page.keyboard.press('m')
  expect((await button.innerText()) === 'stop', 'while meek matches, the button does not say stop')
  await button.click()
  expect((await button.innerText()) === 'match' && (await said(page)).startsWith('match  stopped'), `a match that is stopped says "${await said(page)}"`)
  await button.click()
  await page.waitForFunction(() => /^match  (set|nothing)/.test(document.querySelector('.docked [role="status"]').textContent), null, { timeout: 30000 })
  expect((await off()) < wasOff, `a match leaves ${await off()} of ${wasOff} readings off`)
  await look('after a match')
  for (let i = 0; i < 2 && (await heard()) !== before; i++) {
    await type(page, 'undo')
    await page.waitForFunction((was) => document.querySelectorAll('.readings .row.fix').length === was, wasOff, { timeout: 5000 }).catch(() => {})
  }
  expect((await heard()) === before, 'undo doesn’t bring back what was there before a match')
}

/** What review suggests can be left or taken, one block at a time. */
async function review({ page, expect, look }) {
  if (page.viewportSize().width < 1080) return
  await restAll(page, RESTS[0])
  await type(page, 'layout review')
  const cards = page.locator('.suggestion')
  await cards.first().waitFor()
  await look('review')
  const [all, kept] = [await cards.count(), await cards.first().locator('.name').textContent()]
  await cards.first().getByText('keep mine').click()
  expect((await said(page)) === `keep ${kept}` && (await cards.count()) === all - 1, `after "${await said(page)}" there are ${await cards.count()} of ${all} suggestions`)
  const taken = await cards.first().locator('.name').textContent()
  await cards.first().getByText('take it').click()
  await page.waitForFunction((name) => document.querySelector('.docked [role="status"]').textContent.startsWith(`match ${name}  set`), taken, { timeout: 30000 })
  expect((await cards.filter({ hasText: taken }).count()) === 0, `${taken} was taken, and is still suggested`)
  await type(page, 'undo')
  for (const layout of ['console', 'focus']) {
    await type(page, `layout ${layout}`)
    await nextFrame(page)
    await look(layout)
  }
  expect((await said(page)) === 'layout focus', 'a layout can’t be typed')
}

/** What is refused changes nothing and says what works, and that does work. */
async function refuse({ page, expect, look }) {
  await restAll(page, RESTS[0])
  const before = await stateOf(page)
  const fromLists = ['theme beige', 'font comic', 'dither waves', 'dots 9', 'hear them', 'music loud', 'repeat solo', 'song nothing like it']
  for (const text of [...fromLists, 'go 99:00', 'go home', 'play it again', 'open sesame']) {
    const verb = text.split(' ', 1)[0]
    await enter(page, text)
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
async function typeTooEarly({ page, expect, look }, server) {
  const letGo = server.hold()
  await enter(page, 'song Demo song')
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

/** The song that is open goes on as it was, also when it isn't in the address. One that failed is asked for again. */
async function openAgain({ page, expect }, server) {
  await page.goto(page.url().replace(/#.*/, ''))
  await settled(page)
  for (const text of ['repeat chorus.1', 'play']) await type(page, text)
  const before = await stateOf(page)
  await type(page, 'song demo')
  const other = differs(before, await stateOf(page))
  expect(other.length === 0, `"song demo" while that song is open and plays changes its ${other.join(' and ')}`)
  await type(page, 'stop')

  const alert = page.getByRole('alert')
  server.isBroken = true
  await enter(page, 'song スノハレ')
  await alert.waitFor()
  server.isBroken = false
  await enter(page, 'song スノハレ')
  await alert.waitFor({ state: 'detached', timeout: 5000 }).catch(() => expect(false, 'a song that failed isn’t asked for again'))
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

/** One visit that does all of it. The server can hold a song back, or fail to read it. */
export async function typeOn(site, { width, height, song }) {
  let held = Promise.resolve()
  const server = {
    isBroken: false,
    hold: () => {
      let letGo
      held = new Promise((ready) => (letGo = ready))
      return letGo
    },
  }
  const before = async (page) => {
    await page.route('**/demo/songs.json', (route) => route.fulfill({ json: { songs: NAMES.map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })), house: 0 } }))
    await page.route('**/demo/song.json', async (route) => {
      const name = decodeURIComponent(/#\/song\/(.+)$/.exec(page.url())?.[1] ?? 'Demo song')
      await held
      await route.fulfill(server.isBroken ? { status: 500, json: { error: 'its file is damaged' } } : { json: { ...song, name } })
    })
  }
  const here = await visit(site, { path: 'new.html#/song/Demo%20song', width, height, before })
  for (const step of [typeEverything, matchAll, review, refuse, useTheList, goInAndOut, holdKeys, loseTheLine, sayAloud, typeJapanese, typeTooEarly, openAgain, goToToday]) {
    await step(here, server).catch((error) => here.expect(false, `${step.name}: ${error.message}`))
  }
  return here
}
