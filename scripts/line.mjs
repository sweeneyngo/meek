// The last line of the page, for typing.mjs: how to type on it and read it, and what it does whatever is typed.
import { isOn, nextFrame } from './looks.mjs'

const fieldOf = (page) => page.getByRole('combobox', { name: 'Command', exact: true })
/** The browser's own lists have options too. */
const rowsOf = (page) => page.locator('.docked [role="option"]')
export const isOpen = async (page) => (await fieldOf(page).count()) === 1
export const typed = async (page) => ((await isOpen(page)) ? fieldOf(page).inputValue() : null)
/** The answer to the last command, the way the line says it aloud. After one that was refused, that comes first. */
export const said = async (page) => (await page.locator('.docked [role="status"]').first().textContent()).trim()
const lit = async (page) => (await page.locator('.docked [aria-selected="true"] .name').allTextContents()).join()

/** The song in the address is there, and can be played and mixed. */
export const settled = (page) =>
  page.waitForFunction(() => {
    const name = decodeURIComponent(/^#\/song\/(.+)$/.exec(location.hash)?.[1] ?? 'Demo song')
    return document.querySelector('.transport') && document.querySelector('[data-pane="block"]') && document.title === `${name} · meek`
  })
/** Opens the line, puts this in and presses Enter. */
export async function enter(page, text) {
  await page.keyboard.press('/')
  await page.keyboard.insertText(text)
  await page.keyboard.press('Enter')
}
/** And waits for the song that it opens. */
export async function type(page, text) {
  await enter(page, text)
  if (text.startsWith('song ')) await settled(page)
}

/** Everything that a command can change, as it looks from outside. While the song plays, its clock runs on. */
export const stateOf = (page) =>
  page.evaluate(() => {
    const each = (list, read) => [...document.querySelectorAll(list)].map(read).join(' ')
    const [button, clock] = [...document.querySelectorAll('.transport > *')].map((one) => one.textContent.trim())
    const { backgroundColor, fontFamily } = getComputedStyle(document.documentElement)
    return {
      // Not what is inside the open block: meek may still add to that, and the line says what was done there.
      choices: each('[aria-pressed="true"]:not(.editor *)', (one) => one.querySelector('.name')?.textContent ?? one.textContent.trim()),
      blocks: each('.block', (one) => `${one.querySelector('.name').textContent} ${one.classList.contains('off') ? 'off' : 'on'}`),
      lists: each('header select', (one) => one.value),
      panes: each('[data-pane]', (one) => one.dataset.pane),
      looks: `${backgroundColor} ${fontFamily}`,
      place: button === 'play' ? `${clock} ${each('.head', (one) => one.style.left)}` : 'on the way',
      song: `${document.title} ${location.hash}`,
    }
  })
export const differs = (a, b) => Object.keys(a).filter((what) => a[what] !== b[what])

/** Two states of the page that have nothing in common. */
export const RESTS = [
  { song: 'Demo song', theme: 'signal', font: 'pixel', dither: 'bayer', dots: '3', hear: 'you', music: 'on', block: 'eq', layout: 'bench', show: 'close up', daw: 'REAPER', place: ['stop', 'repeat off', 'go 3'] },
  { song: 'スノハレ', theme: 'ice', font: 'code', dither: 'noise', dots: '5', hear: 'original', music: 'off', block: 'fader', layout: 'bench', show: 'in your DAW', daw: 'REAPER', place: ['stop', 'go 0', 'repeat chorus.1'] },
]
/** The first of them with the look open, where the tiles are. */
export const LOOKING = { ...RESTS[0], layout: 'look', show: 'block' }
/** Whether the line says that something in a block was turned, or that a band came or went. */
export const isTurn = (line) => /^(eq|comp|verb|echo|fader)  ([+-] |.* → )/.test(line)
/** Takes the page back to one of them after a command: the choice it made, or the place in the song. A new song has a new place. */
export async function rest(page, { place, block, ...choices }, line) {
  const [verb] = line.split(' ', 1)
  // A layout goes back to how it comes, and then the one pane is turned again.
  const isArranged = ['layout', 'show', 'look'].includes(verb)
  const plain = verb in choices ? [`${verb} ${choices[verb]}`] : []
  const choice = isArranged ? [`layout ${choices.layout}`, `show ${choices.show}`] : plain
  // A block is switched back by the same command, and a step back is taken on again.
  const again = verb === 'bypass' ? [line] : []
  // What was turned is turned back, or typing the line would have nothing left to do.
  const on = verb === 'undo' ? ['redo'] : isTurn(line) ? ['undo'] : []
  const others = choice.length === 0 || verb === 'song' ? [block, ...place] : []
  for (const text of [...choice, ...again, ...on, ...others]) await type(page, text)
}
export async function restAll(page, to) {
  for (const verb of Object.keys(to)) await rest(page, to, verb)
}

/* ---------- how it is used ---------- */
/** The list opens over the page, a look is tried on while it is lit, and both the focus and the page are where they were afterwards. */
export async function useTheList({ page, expect, look }) {
  await restAll(page, RESTS[0])
  const ground = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  const focus = () => page.evaluate(() => document.activeElement.className)
  const first = await ground()
  await type(page, 'open sesame')
  // A command that works with and without something after it has two rows: every block, match, finish, and the four for a file of a
  // new song: original, off-vocal, vocal and singer.
  // What is said starts with a word of its own, which stands for match here.
  // A list too long for the line ends in how many more there are.
  const words = await said(page)
  const all = words.split(', ').length + Number(/ and (\d+) more$/.exec(words)?.[1] ?? 0) + (await page.locator('.block').count()) + 5
  await page.locator('.wave').focus()
  await page.keyboard.press('/')
  expect((await typed(page)) === '' && (await focus()) !== 'wave', '/ does not open the line')
  const [list, line] = [await page.locator('.docked .list').boundingBox(), await page.locator('.docked').boundingBox()]
  expect(list.y >= 0 && list.y + list.height <= line.y + 1, `the list goes from ${list.y} to ${list.y + list.height}, and the line starts at ${line.y}`)
  expect((await rowsOf(page).count()) === all && (await lit(page)) === '', `an empty line lists ${await rowsOf(page).count()} of ${all} commands and lights "${await lit(page)}"`)
  await look('an open line')
  await page.keyboard.press('Backspace')
  expect(!(await isOpen(page)) && (await focus()) === 'wave', `after a backspace on the empty line, the focus is on "${await focus()}"`)

  await page.evaluate(() => scrollTo(0, 0))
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
  const slid = await page.evaluate(() => scrollY)
  expect(slid === 0, `the page has slid by ${slid}px under the open line`)
  await page.reload({ waitUntil: 'networkidle' })
  expect((await ground()) === first, `"${name}" was only tried on, and is there after a reload`)
}

/** Tab fills in, a row can be pressed, and a press beside the line counts, although what was tried on comes off with it. */
export async function goInAndOut({ page, expect }) {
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

  // This one is so wide that `off` slides away from under the mouse when it comes off too early.
  await page.keyboard.press('f')
  await page.keyboard.type('sharp')
  // Until its file is there the page looks as if in another one, and all of it moves when that comes, away from under the mouse.
  await page.waitForFunction(() => document.fonts.check(`16px ${getComputedStyle(document.documentElement).fontFamily.split(',')[0]}`))
  await nextFrame(page)
  expect((await font()) !== own, 'a typeface is lit, and the page doesn’t show it')
  const musicOff = page.locator('.toolbar').getByRole('button', { name: 'off', exact: true })
  await musicOff.click({ delay: 100 })
  expect((await isOn(musicOff)) && (await said(page)) === 'music off', `a press beside the open line says "${await said(page)}"`)
  // It closes a moment after the press.
  await fieldOf(page).waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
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

/** A key that is held down goes on with what it does. Not once that has opened or closed the line. */
export async function holdKeys({ page, expect }) {
  const hold = async (key, times) => {
    for (let i = 0; i < times; i++) await page.keyboard.down(key)
    await page.keyboard.up(key)
  }
  await page.locator('.parts button').first().focus()
  await hold('t', 4)
  expect((await typed(page)) === 'theme ', `t, held down, makes it "${await typed(page)}"`)
  const fourth = (await rowsOf(page).locator('.name').allTextContents())[3]
  await hold('ArrowDown', 3)
  expect((await lit(page)) === fourth, `three rows down, "${await lit(page)}" is lit, not "${fourth}"`)
  await hold('Enter', 4)
  expect((await said(page)) === fourth, `Enter, held down on "${fourth}", ends with "${await said(page)}"`)
  await type(page, 'theme signal')
}

/** Whatever takes the focus or the pointer away from the line keeps it, and a list that moves under the mouse lights nothing. */
export async function loseTheLine({ page, expect }) {
  const isGone = (what) => fieldOf(page).waitFor({ state: 'detached', timeout: 2000 }).catch(() => expect(false, `the line stays open after ${what}`))
  await page.evaluate(() => scrollTo(0, 0))
  const { x, y } = await page.getByLabel('Song', { exact: true }).boundingBox()
  // A menu and the browser's own list have the pointer from here on, and nobody says when it is let go.
  for (const [what, button, ...at] of [['the right button beside it', 'right', 3, 3], ['a press on a list', 'left', x + 5, y + 5]]) {
    await page.keyboard.press('/')
    await page.keyboard.insertText('theme sig')
    await page.mouse.move(...at)
    await page.mouse.down({ button })
    await isGone(what)
    await page.mouse.up({ button })
    await page.keyboard.press('Escape')
  }

  const button = page.locator('.toolbar').getByRole('button', { name: 'off', exact: true })
  await button.focus()
  await page.keyboard.press('/')
  await page.keyboard.press('Shift+Tab')
  await isGone('Shift and Tab')
  const isBefore = await button.evaluate((one) => one !== document.activeElement && document.querySelector('main').contains(document.activeElement))
  expect(isBefore, 'Shift and Tab leave the line, and the focus isn’t on what is before it')

  await page.keyboard.press('t')
  await rowsOf(page).nth(2).hover()
  const under = await lit(page)
  // This is what Safari says when only the list has moved.
  await rowsOf(page).nth(4).dispatchEvent('mousemove')
  expect(under !== 'theme signal' && (await lit(page)) === under, `the mouse went to "${under}", and "${await lit(page)}" is lit`)
  await page.keyboard.press('Escape')
}

/** What a screen reader says by itself: every answer, also the same one again, and what to write where there is nothing to pick from. */
export async function sayAloud({ page, expect }) {
  await page.evaluate(() => {
    window.told = []
    const news = new MutationObserver((all) => window.told.push(...all.flatMap(({ addedNodes }) => [...addedNodes].map((one) => one.textContent))))
    document.querySelectorAll('.docked [role="status"]').forEach((one) => news.observe(one, { childList: true, subtree: true }))
  })
  for (const text of ['dots 4', 'dots 4', 'go 5', 'dots 3']) await type(page, text)
  const told = (await page.evaluate(() => window.told)).join(' | ')
  expect(told === 'dots 4 | dots 4 | a time such as 0:25, or +5 and -5 | go 5 | dots 3', `it says "${told}"`)
}
