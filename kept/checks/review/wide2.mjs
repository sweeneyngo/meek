// The wide drawing, base against branch: the same actions on both, text and pixels compared after each.
import { chromium, url } from './lib.mjs'
import { writeFileSync } from 'node:fs'
const b = await chromium.launch({ channel: 'chrome' })
const which = process.argv[2] || 'mouse'
const open = async (v, q) => {
  const ctx = await b.newContext({ viewport: { width: 1512, height: 773 }, reducedMotion: 'reduce' })
  const page = await ctx.newPage(); page.errs = []; page.setDefaultTimeout(2500)
  page.on('pageerror', (e) => page.errs.push(e.message))
  await page.goto(url(v, q), { waitUntil: 'load' }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500)
  return page
}
const text = (p) => p.evaluate(() => {
  const clean = (e) => e.innerHTML.replace(/data-slot="[^"]*"/g, '').replace(/ --[xy]: [\d.-]+cq[hw];/g, '').replace(/<canvas[^>]*>/g, '<canvas>')
  return clean(document.getElementById('root'))
})
let same = 0, bad = 0
async function both(name, pages, act) {
  for (const p of pages) { try { await act(p) } catch (e) { p.errs.push(name + ': ' + e.message.split('\n')[0]) } }
  await Promise.all(pages.map((p) => p.waitForTimeout(220)))
  await Promise.all(pages.map((p) => p.mouse.move(5, 400)))
  const [x, y] = await Promise.all(pages.map(text)), [s, t] = await Promise.all(pages.map((p) => p.screenshot()))
  const line = await Promise.all(pages.map((p) => p.locator('.mk-command__last').first().innerText({ timeout: 300 }).catch(() => '(typing)')))
  const ok = x === y && s.equals(t)
  ok ? same++ : bad++
  if (!ok) { let i = 0; while (i < x.length && x[i] === y[i]) i++
    console.log('DIFFERENT', name, '| html', x === y ? 'same' : `at ${i}: base "${x.slice(Math.max(0, i - 40), i + 70)}" branch "${y.slice(Math.max(0, i - 40), i + 70)}"`, '| pixels', s.equals(t) ? 'same' : 'differ', '| last', line)
    writeFileSync(`out/again-${name.replace(/\W+/g, '_')}-base.png`, s); writeFileSync(`out/again-${name.replace(/\W+/g, '_')}-branch.png`, t) }
  const e = pages.map((p) => p.errs.splice(0).join(' ; ')); if (e[0] !== e[1]) console.log('   errors differ in', name, e); else if (e[0]) console.log('   both:', name, e[0].slice(0, 140))
  return line
}
const mid = async (p, sel, n = 0) => { const q = await p.locator(sel).nth(n).boundingBox(); return [q.x + q.width / 2, q.y + q.height / 2] }
const pull = async (p, x, y, dx, dy, o = {}) => { await p.mouse.move(x, y); if (o.key) await p.keyboard.down(o.key); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8); await p.mouse.up(); if (o.key) await p.keyboard.up(o.key) }
if (which === 'mouse') {
  for (const layout of ['bench', 'focus', 'review', 'console', 'library', 'look']) {
    const two = [await open('base', 'screen=' + layout), await open(process.argv[3] || 'branch', 'screen=' + layout)]
    await both(layout + ' as it opens', two, async () => {})
    for (const p of two) await p.context().close()
  }
  const two = [await open('base', 'screen=bench'), await open(process.argv[3] || 'branch', 'screen=bench')]
  const dial = (i) => async (p) => mid(p, '.mk-knob__dial', i)
  for (const [i, dx, dy, o] of [[0, 0, -40], [0, 0, 60], [1, 50, 0], [2, 30, -30], [3, -40, 30], [4, 2, 1], [4, 0, -3], [4, 0, -4], [0, 0, -90, { key: 'Shift' }], [5, 0, -300], [5, 0, 300], [6, 0, 50]])
    await both(`knob ${i} by ${dx},${dy} ${o?.key || ''}`, two, async (p) => pull(p, ...(await dial(i)(p)), dx, dy, o))
  await both('double-click a knob', two, async (p) => p.mouse.dblclick(...(await dial(0)(p))))
  await both('wheel on a knob', two, async (p) => { await p.mouse.move(...(await dial(1)(p))); await p.mouse.wheel(0, -100); await p.mouse.wheel(0, -100); await p.mouse.wheel(0, 100) })
  await both('arrow keys on a knob', two, async (p) => { await p.locator('.mk-knob__dial').nth(2).focus(); for (const k of ['ArrowUp', 'ArrowUp', 'PageUp', 'ArrowLeft', 'PageDown']) await p.keyboard.press(k) })
  await both('press the target', two, async (p) => p.locator('.mk-knob .is-original').first().click())
  await both('press a value', two, async (p) => p.locator('.mk-knob > button').first().click())
  await both('type it', two, async (p) => { await p.keyboard.type('-21.5db'); await p.keyboard.press('Enter') })
  await both('threshold flag', two, async (p) => pull(p, ...(await mid(p, '.mk-plot__level')), 0, 40))
  await both('block 0', two, async (p) => p.locator('.mk-block__name').nth(0).click())
  for (const [n, dx, dy, o] of [[0, 60, -30], [0, -20, 40], [0, 50, 50, { key: 'Shift' }]])
    await both(`point ${n} by ${dx},${dy} ${o?.key || ''}`, two, async (p) => { const [x, y] = await mid(p, '.mk-point', n); await pull(p, x + 6, y + 5, dx, dy, o) })
  await both('double-click the picture', two, async (p) => { const q = await p.locator('.mk-plot').boundingBox(); await p.mouse.dblclick(q.x + q.width * 0.6, q.y + q.height * 0.35) })
  await both('drag the new point', two, async (p) => { const [x, y] = await mid(p, '.mk-point', 1); await pull(p, x - 7, y, 40, -20) })
  await both('wheel on a point', two, async (p) => { await p.mouse.move(...(await mid(p, '.mk-point', 1))); await p.mouse.wheel(0, -100); await p.mouse.wheel(0, -100) })
  await both('keys on a point', two, async (p) => { await p.locator('.mk-point').nth(1).focus(); for (const k of ['ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowDown']) await p.keyboard.press(k) })
  await both('drag a number of a band', two, async (p) => pull(p, ...(await mid(p, '.mk-drag', 0)), 60, 0))
  await both('drag a gain of a band', two, async (p) => pull(p, ...(await mid(p, '.mk-drag.is-you', 1)), -40, 10))
  await both('dynamic', two, async (p) => p.getByText('static').first().click())
  await both('kind of band', two, async (p) => p.locator('.mk-band select').first().selectOption('highshelf'))
  for (const n of [0, 1, 2, 3]) await both('+ band ' + n, two, async (p) => p.locator('.mk-menu--bands button').nth(n).click())
  await both('delete on a point', two, async (p) => { await p.locator('.mk-point').nth(2).focus(); await p.keyboard.press('Delete') })
  await both('drop a band', two, async (p) => p.locator('.mk-band__drop').first().click())
  await both('verb', two, async (p) => p.locator('.mk-block__name', { hasText: 'verb' }).click())
  await both('pre-delay flag', two, async (p) => pull(p, ...(await mid(p, '.mk-plot__time')), 45, 0))
  await both('note of the pre-delay', two, async (p) => p.locator('.mk-knob > button.is-dim').first().click())
  await both('pre-delay knob, free', two, async (p) => pull(p, ...(await dial(0)(p)), 0, -50))
  await both('note again', two, async (p) => p.locator('.mk-knob > button.is-dim').first().click())
  await both('pre-delay knob, as notes', two, async (p) => pull(p, ...(await dial(0)(p)), 0, -30))
  await both('wheel on notes', two, async (p) => { await p.mouse.move(...(await dial(0)(p))); await p.mouse.wheel(0, -100) })
  await both('style', two, async (p) => p.locator('.mk-menu--styles button').nth(2).click())
  await both('echo', two, async (p) => p.locator('.mk-block__name', { hasText: 'echo' }).click())
  await both('time flag', two, async (p) => pull(p, ...(await mid(p, '.mk-plot__time')), -60, 0))
  await both('lift in the song', two, async (p) => pull(p, ...(await mid(p, '.mk-lift', 1)), 0, 12))
  await both('seek', two, async (p) => { const q = await p.locator('.mk-song__wave').boundingBox(); await pull(p, q.x + q.width * 0.2, q.y + q.height - 6, 300, 0) })
  await both('a part of the song', two, async (p) => p.locator('.mk-song__parts button').nth(2).click())
  console.log(`${same} the same, ${bad} different`)
}
if (which === 'more') {
  let two = [await open('base', 'screen=bench'), await open(process.argv[3] || 'branch', 'screen=bench')]
  await both('drag a block', two, async (p) => { const [x, y] = await mid(p, '.mk-block__name', 1); await pull(p, x, y, 260, 4) })
  await both('a slot', two, async (p) => p.locator('.mk-slot').nth(1).click())
  await both('add from the slot', two, async (p) => p.locator('.mk-menu button', { hasText: 'gate' }).last().click())
  await both('undo that', two, async (p) => p.keyboard.press('u'))
  await both('turn off', two, async (p) => p.locator('.mk-power').nth(1).click())
  await both('match', two, async (p) => { await p.keyboard.press('Escape'); await p.keyboard.press('m'); await p.waitForTimeout(1500) })
  for (const k of ['a', 'a', ']', ']', '[', 'b', 'b', 'l', 'l', 'u', 'u', 'r', 'v', ' ', ' ']) await both('key ' + JSON.stringify(k), two, async (p) => { await p.locator('.mk[tabindex]').first().focus(); if (k === ' ') { return } await p.keyboard.press(k) })
  for (const k of ['p', 't', 'f', '/']) await both('key ' + k + ' and Escape', two, async (p) => { await p.keyboard.press(k); await p.waitForTimeout(100); await p.keyboard.press('Escape') })
  for (const k of ['2', '3', '4', '5', '6', '1']) await both('key ' + k, two, async (p) => { await p.locator('.mk[tabindex]').first().focus(); await p.keyboard.press(k) })
  const lines = ['route parallel', 'match', 'vocal | eq | fet 4:1 | opto > plate 1.8s > 1/4', 'match comp.1', 'add comp after eq', 'add verb', 'add gate before eq', 'add split', 'add foo', 'rm gate', 'mv comp.1 1', 'bypass eq', 'lock eq', 'split comp.1', 'part chorus', 'close exact', 'bpm 100', 'hear dry', 'music off', 'theme amber', 'theme #0e0c0c #f1ece6 #ff4a14 #38b6e8', 'font terminal', 'titles pixel', 'dither dots', 'dots 4', 'scan off', 'save mine', 'take 2', 'undo', 'redo', 'comp.1 ratio 3', 'verb pre-delay 1/64', 'verb pre-delay 30ms', 'eq + bell 3.2k +2 q1.1', 'eq output 3', 'eq 1', 'eq 9 200', 'eq 1 200 +3 q1.5', 'eq 1 off', 'eq 1 dynamic', 'eq 1 highshelf', 'eq 1 +3', 'eq - 1', 'fader level 2', 'nonsense']
  for (const line of lines) { const l = await both('typed: ' + line, two, async (p) => { await p.locator('.mk[tabindex]').first().focus(); await p.keyboard.press('/'); await p.waitForTimeout(80); await p.locator('.mk-command input').fill(line); await p.waitForTimeout(40); await p.keyboard.press('Enter'); await p.waitForTimeout(line.startsWith('match') ? 900 : 250) }); if (/^eq [\d-]/.test(line)) console.log('     ', line, '->', l) }
  await both('lane level', two, async (p) => pull(p, ...(await mid(p, '.mk-lane__level')), 0, 20))
  for (const layout of ['look', 'library', 'review']) await both('layout ' + layout, two, async (p) => { await p.locator('.mk[tabindex]').first().focus(); await p.keyboard.press('/'); await p.waitForTimeout(60); await p.locator('.mk-command input').fill('layout ' + layout); await p.keyboard.press('Enter') })
  console.log(`${same} the same, ${bad} different`)
}
await b.close()
