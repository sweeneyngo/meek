// Opens the built guides in Chrome, presses everything and says what broke. Keeps pictures of it.
//   node docs/guides/check.mjs <folder make.mjs built> <folder for pictures>
// Needs `pnpm -C ui install` and Chrome.
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSite } from '../../scripts/chrome.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const [, , built, pictures] = process.argv
if (!pictures) throw new Error('say which folder was built, and where the pictures go')
mkdirSync(pictures, { recursive: true })

/** At the first two everything is pressed. The others are each just past a point where the page is laid out anew. */
const WALKED = [1440, 375]
const SEEN = [1181, 1180, 901, 761, 521, 320]
const site = await openSite(built, { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
const [chrome, address] = [site.chrome, `${site.address}guides/`]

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
    if (!text || !one.checkVisibility() || one.closest('.aloud, option')) continue
    const name = `"${one.textContent.trim().slice(0, 30)}"`
    const end = endOf(one)
    if (/undefined|NaN|Infinity|\[object/.test(one.textContent)) wrong.push(`${name} is not a word`)
    if (/\b(white|orange|blue|gray|grey)\b/i.test(one.textContent))
      wrong.push(`${name} names a color, and themes change it`)
    if (parseFloat(getComputedStyle(one).fontSize) < 13) wrong.push(`${name} is too small`)
    if (isCut(one, end)) wrong.push(`${name} is cut off`)
    else if (end > innerWidth + 1) wrong.push(`${name} sticks out`)
    // The way back under a knob may be wider than its knob: it is centred, and there is room beside it.
    else if (end > (one.closest('td, th') ?? one).getBoundingClientRect().right + 1 && !one.matches('.mk-knob button'))
      wrong.push(`${name} runs over what is beside it`)
  }
  for (const file of document.querySelectorAll('.file:has(i)')) {
    const [name, number] = [file.querySelector('span'), file.querySelector('i')]
    const beside = file.clientHeight < 40 && innerWidth > 360
    if (beside && endOf(name) > number.getBoundingClientRect().left + 1)
      wrong.push(`${name.textContent} is under its number`)
  }
  const nameOf = (one) => one.getAttribute('aria-label') ?? one.textContent
  for (const one of document.querySelectorAll('main button, main [role=slider]')) {
    if (one.checkVisibility({ visibilityProperty: true }) && !/[a-z]{3}/i.test(nameOf(one)))
      wrong.push(`"${nameOf(one)}" doesn't say what it does`)
  }
  const sliders = [...document.querySelectorAll('[role=slider]')].map(nameOf)
  sliders.forEach((name, i) => sliders.indexOf(name) < i && wrong.push(`two knobs are called "${name}"`))
  for (const canvas of document.querySelectorAll('canvas[role=img]')) {
    if (!canvas.checkVisibility()) continue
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

/** Which of the two voices are lit up in the pictures of a reading. */
const litVoices = () => {
  const style = getComputedStyle(document.documentElement)
  const seen = [...document.querySelectorAll('.ears canvas')].filter((canvas) => canvas.checkVisibility())
  const dots = new Set(
    seen.flatMap((canvas) => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
      return [...new Set(new Uint32Array(data.buffer))]
    }),
  )
  return ['original', 'you'].filter((name) => dots.has(abgr(style.getPropertyValue(`--${name}`).trim())))
}
/**
 * How loud what you hear of a reading is, in dB: in its lit part, in the rest, and all of it. Worked out, not played.
 * `less` leaves out something that should be between the sound and your ears.
 */
const loudnessOf = async ([name, voice, less]) => {
  const RATE = 48000
  const how = { ...SOLO[name], [less]: undefined }
  const boxes = EARS.lit[name]?.[voice] ?? [[0, SHOWN]]
  const parts = await Promise.all([`ears-${voice}`, ...(how.music ? ['ears-music'] : [])].map(clipOf))
  const live = context
  context = new OfflineAudioContext(2, RATE * SHOWN, RATE)
  const sum = new GainNode(context)
  function play(buffer, to) {
    const source = new AudioBufferSourceNode(context, { buffer })
    source.connect(to)
    source.start()
  }
  parts.forEach((buffer) => play(buffer, sum))
  solo(how, boxes)(sum, play).connect(context.destination)
  const rendering = context.startRendering()
  context = live
  const sound = await rendering
  const [lit, rest] = [
    { power: 0, count: 0 },
    { power: 0, count: 0 },
  ]
  const sides = [sound.getChannelData(0), sound.getChannelData(1)]
  for (let i = 0; i < sound.length; i++) {
    const part = boxes.some(([from, to]) => i >= from * RATE && i < to * RATE) ? lit : rest
    part.power += sides[0][i] ** 2 + sides[1][i] ** 2
    part.count += 1
  }
  const all = { power: lit.power + rest.power, count: sound.length }
  return [lit, rest, all].map(({ power, count }) => 10 * Math.log10(power / Math.max(1, count) + 1e-12))
}

/* ---------- opening it, and what every visit shares ---------- */
async function visit(width) {
  const wrong = []
  const known = new Set()
  const page = await chrome.newPage({ viewport: { width, height: 900 } })
  page.on('pageerror', (error) => wrong.push(error.message))
  page.on('console', (message) => message.type() === 'error' && wrong.push(message.text()))
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  // A strip that sticks to the top would cover whatever is photographed.
  await page.addStyleTag({ content: '.top { position: static !important }' })
  /** Gives something five seconds to become true in the page. */
  async function until(what, about, otherwise) {
    for (let tries = 0; tries < 100; tries++) {
      if (await page.evaluate(what, about)) return
      await page.waitForTimeout(50)
    }
    wrong.push(otherwise)
  }
  /** Waits until these clips are what sounds, and not the ones before them. */
  function sounds(...names) {
    const areThey = async (all) => {
      const buffers = await Promise.all(all.map((name) => clips.get(name)))
      return heard?.name === all[0] && buffers.every((buffer, i) => buffer && buffer === heard.sources?.[i]?.buffer)
    }
    return until(areThey, names, `${names.join(' and ')} should sound, and does not`)
  }
  return {
    page,
    wrong,
    state: (what, about) => page.evaluate(what, about),
    /** Says what is wrong with the page as it is now, and leaves out what it said before. */
    look: async (when) => {
      const fresh = (await page.evaluate(looksWrong)).filter((what) => !known.has(what))
      fresh.forEach((what) => known.add(what))
      wrong.push(...fresh.map((what) => `${when}: ${what}`))
    },
    expect: (fine, what) => fine || wrong.push(what),
    keep: (selector, name) => page.locator(selector).screenshot({ path: join(pictures, `${name}-${width}.png`) }),
    button: (name, within = 'main') => page.locator(within).getByRole('button', { name, exact: true }),
    until,
    sounds,
    leave: async () => {
      await page.close()
      return [...new Set(wrong)].map((what) => `${width}px: ${what}`)
    },
  }
}
const isPressed = async (button) => (await button.getAttribute('aria-pressed')) === 'true'

/* ---------- the visits ---------- */
/** Each link at the top goes to its guide, says that you are there, and leaves its name in sight. */
async function pressLinks({ page, state, expect }) {
  const links = page.locator('.top__nav a')
  for (let i = (await links.count()) - 1; i >= 0; i--) {
    await links.nth(i).click()
    const name = await links.nth(i).textContent()
    const lit = `.top__nav a:nth-child(${i + 1})[aria-current]`
    const arrived = await page.waitForSelector(lit, { timeout: 2000 }).catch(() => null)
    const [seen, all] = await state(() => {
      const { top } = document.querySelector(`${location.hash} h2`).getBoundingClientRect()
      return [top >= 0 && top < innerHeight / 2, document.querySelectorAll('.top__nav [aria-current]').length]
    })
    expect(arrived && seen && all === 1, `the link "${name}" does not take you to its guide, or does not say so`)
  }
}

/** Each card starts, going to another keeps the place, and pressing again stops. */
async function pressCards({ page, state, sounds, expect }) {
  const cards = page.locator('.sum .card button')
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

/**
 * The readings that each unit sets. In the second round, a step may leave its unit alone and sound like the line before if these were
 * right already. Any other step that changes nothing is a mistake, and so are two: then the second round is hardly one.
 */
const TURNS = {
  delay: ['delay'],
  room: ['reverb', 'width'],
  eq: ['presence', 'esses'],
  comp: ['evenness'],
  level: ['level', 'swing'],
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
  const [clipsHeard, different, still, mistaken] = await state(async (turns) => {
    const buffers = await Promise.all(clips.values())
    const printOf = (buffer) => buffer.getChannelData(0).reduce((sum, value, i) => sum + value * (i % 97), 0)
    const prints = await Promise.all(SONG.steps.map(async (_, i) => printOf(await clipOf(`heard-${i + 1}`))))
    const says = [...document.querySelectorAll('.line__did')].map((one) => one.textContent === 'nothing left to change')
    const [still, mistaken] = [[], []]
    for (const [i, { unit, settings }] of SONG.steps.entries()) {
      const before = SONG.steps[i - 1]
      const isStill = JSON.stringify(settings) === JSON.stringify(before?.settings)
      const wasRight = i >= SONG.steps.length / 2 && turns[unit].every((name) => before.readings.find((one) => one.name === name).ok)
      if (isStill) still.push(unit)
      if (says[i + 1] !== isStill || (prints[i] === prints[i - 1]) !== isStill || (isStill && !wasRight)) mistaken.push(i + 1)
    }
    return [clips.size, new Set(buffers.map(printOf)).size, still, mistaken]
  }, TURNS)
  expect(!mistaken.length, `line ${mistaken.join()} changes nothing by mistake, or says so and does`)
  // The EQ goes by your vocal as it came, so its second turn changes nothing. Of the others at most one may find nothing to do.
  const others = still.filter((unit) => unit !== 'eq')
  expect(
    clipsHeard === last + 4 && different === clipsHeard - still.length && still.length === others.length + 1 && others.length < 2,
    `${clipsHeard} clips, ${different} of them different, and nothing left to change in ${still.join(', ') || 'none'}`,
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('match', '.matching__bar').click()
  expect(await isPressed(lines.nth(last - 1)), 'without motion, match does not go straight to the end')
}

/** Every reading of both voices: it says something, its pictures and its sound are there, and the place is kept. */
async function pressReadings({ page, state, sounds, look, expect, keep, button }) {
  const readings = await state(() => READINGS.map(({ name }) => name))
  await button('you', '#ears .hearing').click()
  await sounds('ears-you')
  const told = new Set()
  for (const [how, voice] of [
    ['as it came', 'you'],
    ['as meek sets it', 'set'],
  ]) {
    await button(how, '#ears .hearing').click()
    for (const name of readings) {
      await button(name, '.ears__menu').click()
      await sounds(`ears-${voice}`)
      await look(`"${name}" ${how}`)
      if (voice === 'set') {
        const lit = await state(litVoices)
        expect(lit.length === 2, `"${name}" lights up ${lit.join() || 'nothing'}`)
      }
      const [facts, amounts, rows] = await state(() =>
        [
          document.querySelector('.ears__told').textContent,
          [...document.querySelectorAll('.ears .card__amount')].filter((one) => one.checkVisibility()),
          document.querySelectorAll('.ears__told dd').length,
        ].map((one) => (Array.isArray(one) ? one.map(({ textContent }) => textContent).join(' / ') : one)),
      )
      told.add(facts + amounts)
      expect(rows >= 5 && /\d|can’t tell/.test(amounts), `"${name}" ${how} says too little: ${amounts}`)
      if (['reverb', 'presence', 'tone'].includes(name)) await keep('#ears', `${name.replace(' ', '-')}-${voice}`)
    }
  }
  expect(
    told.size === 2 * readings.length,
    `only ${told.size} of ${2 * readings.length} readings say something of their own`,
  )
  expect((await state(() => place('ears'))) !== null, 'the sound stops while you go through the readings')
  await button('original', '#ears .hearing').click()
  await sounds('ears-original')
  await button('original', '#ears .hearing').click()
  expect((await state(() => heard)) === null, 'the original of a reading does not stop')
}

/** What you hear of a reading is there, and it is the part the page says. */
async function hearReadings() {
  const here = await visit(1180)
  const { page, state, sounds, expect, button } = here
  await button('original', '#ears .hearing').click()
  await sounds('ears-original')
  for (const [name, { sides, lit, band }] of await state(() => Object.entries(SOLO))) {
    for (const voice of ['original', 'set', 'you']) {
      const [inside, outside, all] = await page.evaluate(loudnessOf, [name, voice])
      // Yours has no reverb of its own, so there is nothing to check but that you hear nothing.
      const none = await state(([name, voice]) => amountOf(READINGS.find((one) => one.name === name), voice) === 'none', [name, voice]) // prettier-ignore
      if (none && !sides) continue
      // A moment that counts may not be in this line, and then there is only the whole of it to listen to.
      const heard = inside < -100 ? all : inside
      expect(none ? all < -90 : heard > -40, `"${name}" of ${voice} sounds at ${Math.round(heard)} dB`)
      if (lit && !none) expect(inside > outside - 12, `"${name}" of ${voice} is drowned by the rest`)
      if (!band) continue
      const [, , whole] = await page.evaluate(loudnessOf, [name, voice, 'band'])
      expect(all < whole - 2, `"${name}" of ${voice} sounds the same without its band`)
    }
  }
  return here.leave()
}

/** Every unit in every DAW, and every knob: the plug-in follows it, and it finds its way back. */
async function pressMixer({ page, wrong, state, look, expect, keep, button }, width) {
  const seen = () =>
    state(() => ({
      plugin: document.querySelector('.open .mk-pane + .mk-pane .mk-pane__name').textContent,
      controls: [...document.querySelectorAll('.control')].map((one) => one.textContent),
      near: [...document.querySelectorAll('.control.is-near')].map((one) => one.textContent),
      tip: document.querySelector('.open .mk-pane > .note').textContent,
      isSeen: document.querySelector('.open__meek').getBoundingClientRect().top < innerHeight,
      picture: document.querySelector('.open__picture canvas').toDataURL(),
    }))
  const units = await state(() =>
    [...document.querySelectorAll('.strip__slot, .strip button.strip__level')].map((one) => one.className),
  )
  expect(units.length === 5, `${units.length} units on the mixer`)
  for (const daw of await page.locator('#daw .mk-words button').allTextContents()) {
    await button(daw, '#daw').click()
    for (let i = 0; i < units.length; i++) {
      await page.locator('.strip__slot, .strip button.strip__level').nth(i).click()
      const first = await seen()
      const where = `${first.plugin} in ${daw}`
      expect(first.isSeen, `opening ${where} shows nothing you can see`)
      await look(where)
      const knobs = page.locator('.open__meek .mk-knob__dial')
      for (let k = 0; k < (await knobs.count()); k++) {
        await knobs.nth(k).focus()
        const before = await seen()
        const up = (await knobs.nth(k).getAttribute('aria-valuenow')) < 50
        for (let n = 0; n < 5; n++) await page.keyboard.press(up ? 'ArrowUp' : 'ArrowDown')
        const after = await seen()
        expect(before.picture !== after.picture, `knob ${k + 1} of ${where} leaves the picture as it is`)
        const follows = before.near.length === 1 && after.near.length === 1 && before.near[0] !== after.near[0]
        expect(follows || / has no knob for /.test(before.tip), `knob ${k + 1} of ${where} turns nothing there`)
        if (k === 0) await look(`${where}, turned`)
        // At both ends too, where a picture may have run out of room.
        const ends = []
        for (const key of ['Home', 'PageUp', 'End', 'PageDown']) {
          await page.keyboard.press(key)
          ends.push((await seen()).picture)
        }
        expect(new Set(ends).size === 4, `knob ${k + 1} of ${where} leaves the picture as it is at an end`)
        const home = page.locator('.open__meek .mk-knob').nth(k).locator('button')
        if (await home.isVisible()) await home.click()
        else wrong.push(`knob ${k + 1} of ${where} shows no way back`)
        const back = await seen()
        expect(back.controls.join() === before.controls.join(), `knob ${k + 1} of ${where} does not go back`)
      }
      if (daw === 'REAPER' || i === 2) await keep('#daw', `${first.plugin.replace(' ', '-')}`)
    }
  }
  // By hand, on the first knob there is.
  await page.locator('.strip__slot').first().click()
  const dial = page.locator('.open__meek .mk-knob__dial').first()
  await dial.scrollIntoViewIfNeeded()
  const { x, y, width: wide } = await dial.boundingBox()
  const before = await dial.getAttribute('aria-valuetext')
  await page.mouse.move(x + wide / 2, y + wide / 2)
  await page.mouse.down()
  await page.mouse.move(x + wide / 2, y + wide / 2 + 60, { steps: 6 })
  await page.mouse.up()
  const after = await dial.getAttribute('aria-valuetext')
  expect(before !== after, 'dragging a knob does not turn it')
  await page.mouse.move(x + wide / 2, y + 200)
  expect((await dial.getAttribute('aria-valuetext')) === after, 'a knob goes on turning after you let go')

  const rows = page.locator('.same li')
  for (let i = 0; i < (await rows.count()); i++) {
    const knob = rows.nth(i).locator('.mk-knob__dial')
    if (!(await knob.count())) continue
    const said = () => rows.nth(i).locator('.same__said').allTextContents()
    const before = await said()
    await knob.focus()
    for (let n = 0; n < 8; n++) await page.keyboard.press('ArrowDown')
    const after = await said()
    const still = after.filter((text, k) => text === before[k] && !text.includes('no such knob'))
    expect(!still.length, `row ${i + 1} of the numbers stays at ${still.join(' and ')}`)
  }
  await look('the numbers, turned')
  if (width === 375) await keep('.same', 'numbers')
}

/** Whether these clips are all there, loud enough to hear, and none is another one again. */
const areDifferent = async (names) => {
  const prints = await Promise.all(
    names.map(async (name) => {
      const side = (await clipOf(name)).getChannelData(0)
      const loud = Math.sqrt(side.reduce((sum, value) => sum + value * value, 0) / side.length)
      return loud > 0.005 && side.reduce((sum, value, i) => sum + value * (i % 97), 0)
    }),
  )
  return prints.every(Boolean) && new Set(prints).size === names.length
}

/** Which marks are wrong: what the data calls a mistake is filled, in the table, the lamps and the mixes, and nothing else. */
const badMarks = () => {
  const probe = document.body.appendChild(document.createElement('i'))
  probe.style.color = 'var(--you)'
  const fill = getComputedStyle(probe).color
  probe.remove()
  const { files, chains, close } = TRUST
  const wrong = (word) => !['Match', 'By ear'].includes(word)
  // As they stand on the page: the music left, twelve readings, the lines, and a cell with five lamps for every file.
  const mistakes = [
    ...files.map(() => false),
    ...files[0].readings.flatMap((_, r) => files.map(({ readings }) => readings[r].state === 'wrong')),
    ...files.map(({ lines }) => lines !== files[0].lines),
    ...files.flatMap(({ lamps }) => [false, ...lamps.map(wrong)]),
    ...chains.flatMap(({ after, lamps }) => [after > close, ...lamps.map(wrong)]),
  ]
  const all = [...document.querySelectorAll('.files tbody td, .lamps i, .chain__after > :last-child')]
  if (all.length !== mistakes.length) return [`${all.length} places for ${mistakes.length} readings`]
  const isFilled = (one) => getComputedStyle(one).backgroundColor === fill
  return all.filter((one, i) => isFilled(one) !== mistakes[i]).map((one) => `"${one.textContent}"`)
}

/** Every kind of file: its column lights up, the text says what the column does, and you hear it from where you were. */
async function pressFiles({ page, state, sounds, look, expect, keep, button }) {
  const heads = page.locator('.files thead button')
  const count = await heads.count()
  await button('the singer alone', '#trust').click()
  await sounds('file-0')
  await heads.nth(3).click()
  await sounds('file-0')
  await button('what meek gets', '#trust').click()
  for (let i = count - 1; i >= 0; i--) {
    // By its name, or by any of its cells.
    await (i % 2 ? heads.nth(i) : page.locator(`.files tbody tr:nth-child(${i + 2}) td:nth-child(${i + 2})`)).click()
    await sounds(`file-${i}`)
    const [picked, marks, missing] = await state((at) => {
      const cells = [...document.querySelectorAll('.files td.is-picked')]
      const { name, lines, readings, lamps } = TRUST.files[at]
      const said = (label) =>
        [...document.querySelectorAll('.files__told dt')].find((dt) => dt.textContent === label)?.nextSibling
          .textContent
      const of = (state) => readings.filter((one) => one.state === state)
      const want = [
        ...of('wrong').map((one) => ['wrong', `${one.name} ${one.text}`]),
        ...(of('wrong').length || lines !== TRUST.files[0].lines ? [] : [['wrong', 'nothing']]),
        ...of('quiet').map((one) => ['says nothing', one.name]),
        ...lamps.flatMap((word, k) => (word === 'Match' ? [] : [['a perfect copy', `${TRUST.lamps[k]} ${word}`]])),
        ...(lamps.every((word) => word === 'Match') ? [['a perfect copy', 'Match on all five blocks']] : []),
      ]
      const right = document.querySelector('.files__picked .card__top').textContent === `from ${name}`
      return [
        cells.map((cell) => cell.cellIndex - 1),
        cells.filter((cell) => cell.querySelector('i + .aloud')).length,
        [
          ...want.filter(([label, text]) => !said(label)?.includes(text)).map(([, text]) => text),
          ...(right ? [] : [name]),
        ],
      ]
    }, i)
    expect(await isPressed(heads.nth(i)), `file ${i + 1} is not picked`)
    expect(
      picked.length === 15 && picked.every((column) => column === i) && marks === 12,
      `file ${i + 1} lights up ${picked.length} cells of columns ${[...new Set(picked)].join()}, ${marks} of them readings`,
    )
    expect(!missing.length, `file ${i + 1} doesn't say: ${missing.join(', ')}`)
    await look(`file ${i + 1}`)
    if (i === 5) await keep('#trust', 'files')
  }
  await heads.first().click()
  await page.waitForTimeout(100)
  await sounds('file-0')
  const names = Array.from({ length: count }, (_, i) => `file-${i}`)
  expect(
    count === 7 && (await page.evaluate(areDifferent, names)),
    'two kinds of files sound the same, or like nothing',
  )
  const wordless = await state(
    () =>
      [...document.querySelectorAll('.files .is-right, .files td.is-wrong')].filter(
        (cell) => !cell.lastChild.textContent,
      ).length,
  )
  expect(wordless === 0, `${wordless} readings have no number`)
}

/** Every mix: both voices sound, with the music and without, and going on to the next mix keeps the voice. */
async function pressChains({ page, state, sounds, look, expect, keep, button }) {
  const rows = page.locator('.chain[aria-pressed]')
  const count = await rows.count()
  await rows.first().click()
  await button('you', '#trust').click()
  for (let i = 0; i < count; i++) {
    await rows.nth(i).click()
    await sounds(`chain-${i}-set`)
    expect(await isPressed(rows.nth(i)), `mix ${i + 1} is not picked`)
    const missing = await state((at) => {
      const { is, set, before, after, lamps } = TRUST.chains[at]
      const off = lamps.flatMap((word, k) => (word === 'Match' ? [] : [`${TRUST.lamps[k]} ${word}`]))
      const want = [is, set, ...[before, after].map((db) => `${db.toFixed(1)} dB`), ...off]
      const said = document.querySelector('#trust .step:nth-of-type(2) .facts').textContent
      return want.filter((text) => !said.includes(text))
    }, i)
    expect(!missing.length, `mix ${i + 1} doesn't say: ${missing.join(', ')}`)
    const marks = await state(badMarks)
    expect(!marks.length, `with mix ${i + 1} picked, the marks are wrong: ${marks.join(', ')}`)
    await look(`mix ${i + 1}`)
  }
  await button('original', '#trust').click()
  await sounds(`chain-${count - 1}-original`)
  expect((await state(() => heard?.sources?.length)) === 1, 'the voice alone is not alone')
  await button('the music', '#trust').click()
  await sounds(`chain-${count - 1}-original`, 'chain-music')
  await keep('#trust', 'chains')
  await button('original', '#trust').click()
  expect((await state(() => heard)) === null, 'a mix does not stop')
  const names = Array.from({ length: count }, (_, i) => [`chain-${i}-original`, `chain-${i}-set`]).flat()
  expect(count >= 9 && (await page.evaluate(areDifferent, names)), 'two mixes sound the same, or like nothing')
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
  await pressLinks(here)
  await pressCards(here)
  await pressLines(here)
  await pressReadings(here)
  await pressMixer(here, width)
  await pressFiles(here)
  await pressChains(here)
  await pressMap(here)
  await tryThemes(here, width)
  return here.leave()
}

/** A look at how it is laid out, with little pressed. */
async function glance(width) {
  const here = await visit(width)
  await here.look('at first')
  await here.button('reverb width', '.ears__menu').click()
  await here.page.locator('.strip__slot').nth(2).click()
  await here.look('a reverb')
  await here.page.locator('.files thead button').last().click()
  await here.page.locator('.chain').last().click()
  await here.look('a file and a mix')
  const marks = await here.state(badMarks)
  here.expect(!marks.length, `the marks are wrong: ${marks.join(', ')}`)
  await here.button('add a song', '#map').click()
  await here.look('"add a song"')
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
  // The page notes every line itself: looking from here now and then can miss one.
  await state(() => {
    window.went = []
    const look = () => {
      const at = [...document.querySelectorAll('.line')].findIndex((line) => line.ariaPressed === 'true')
      if (at !== went.at(-1)) went.push(at)
    }
    const changes = { subtree: true, attributeFilter: ['aria-pressed'] }
    new MutationObserver(look).observe(document.querySelector('.line').parentElement, changes)
  })
  await button('match', '.matching__bar').click()
  await button('match', '.matching__bar').waitFor()
  const [seen, last] = [await state(() => went), (await page.locator('.line').count()) - 2]
  expect(seen.join() === Array.from({ length: last + 1 }, (_, i) => i).join(), `match goes through ${seen.join(', ')}`)
  await button('match', '.matching__bar').click()
  await page.locator('.line').nth(3).click()
  await page.waitForTimeout(1500)
  expect((await now()) === 3, 'match goes on after you press a line')
  return here.leave()
}

/** While a sound loads, its button is only framed, because you still hear the one before. */
async function waitForSound() {
  const here = await visit(1440)
  const { page, until, sounds, button } = here
  let load
  const held = new Promise((resolve) => (load = resolve))
  await page.route('**/file-5.mp3', async (route) => {
    await held
    await route.continue()
  })
  const isLit = (want) => {
    const [got] = document.querySelectorAll('#trust [aria-label="hear"] button')
    const isFilled = getComputedStyle(got).backgroundColor !== 'rgba(0, 0, 0, 0)'
    return got.ariaPressed === 'true' && isFilled === want
  }
  await page.locator('.files thead button').nth(4).click()
  await button('what meek gets', '#trust').click()
  await sounds('file-4')
  await until(isLit, true, 'what sounds does not light up')
  await page.locator('.files thead button').nth(5).click()
  await until(isLit, false, 'a sound that still loads looks as if it played')
  load()
  await sounds('file-5')
  await until(isLit, true, 'a sound that has loaded does not light up')
  return here.leave()
}

const visits = [...WALKED.map(walk), ...SEEN.map(glance), watchMatch(), hearReadings(), waitForSound()]
const wrong = (await Promise.all(visits)).flat()
await site.close()
console.log(wrong.length ? wrong.join('\n') : `nothing broke at ${[...WALKED, ...SEEN].join(', ')}px`)
process.exit(wrong.length ? 1 : 0)
