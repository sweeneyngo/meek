import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { Refused } from './api'
import { goOn } from './covering'
import { drag, drawPane, fakeMeek, file, paneOn } from './fake-adding'
import { harness } from './fake-brain'
import { tick } from './fixtures'
import { isSame } from './rack'
import type { Song } from './types'
import { createUndo } from './undo'

beforeAll(drawPane)
afterAll(() => void vi.unstubAllGlobals())

type Page = Awaited<ReturnType<typeof paneOn>>
/** What has your color, which is one thing at a time. */
const next = (page: Page) => page.tagged('button').filter(({ on }) => String(on['class']).includes('main')).map((one) => one.kids.map(({ text }) => text).join('').trim())
/** The files are heard one after another. */
async function settled() {
  for (let i = 0; i < 12; i++) await tick()
}
async function drop(...names: string[]) {
  await drag('drop', ...names.map(file))
  await settled()
}
async function blocks({ opened }: Page) {
  const rack = await harness().rack()
  opened.value = { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }
  await settled()
}

it('three files dropped at once and `finish` make a song, and the form stays until that is there', async () => {
  const songs: Record<string, Partial<Song>> = {}
  const meek = fakeMeek(songs)
  const page = await paneOn(meek)
  expect([next(page), page.text().includes('the same song, without the singer')]).toEqual([['pick files'], true])
  await page.act('finish')
  expect(page.line.said.value).toMatchObject({ isWrong: true })

  await drop('memo.m4a', 'Night Train.mp3', 'Night Train (off).wav')
  expect(meek.calls.splice(0)).toEqual(['hold 1 memo.m4a', 'hold 2 Night Train.mp3', 'hold 3 Night Train (off).wav'])
  expect([next(page), page.line.said.value.text]).toEqual([['finish'], 'pick files  all three are here'])
  for (const why of ['the singer is in this one', 'the same music, without the singer', 'a voice alone']) expect(page.text()).toContain(why)

  page.opened.value = { kind: 'opening' }
  await page.press('finish')
  await settled()
  expect([meek.calls.splice(0), page.session.selected.value, page.finish.mock.calls]).toEqual([['make Night Train'], 'Night Train', []])
  expect([page.adding.shown.value, next(page), page.text().includes('making your cover')], 'nothing else is on the page before the song is').toEqual(['new', [], true])
  await blocks(page)
  expect([page.finish.mock.calls, page.adding.shown.value, page.line.said.value.text]).toEqual([[[false]], null, 'finish  done'])

  // The next one starts with nothing, and a name that is taken gets a number, which you can see and change.
  await page.act('new', 'song')
  expect(next(page)).toEqual(['pick files'])
  await drop('Night Train.mp3', 'off.wav')
  expect([next(page), page.text().includes('sing later')]).toEqual([['pick your voice'], true])
  await page.act('sing', 'later')
  await settled()
  expect([meek.calls.at(-1), page.adding.shown.value]).toEqual(['make Night Train 2', 'vocal'])
})

it('a wrong file is named in its own lane and the others stay, and what you say of a file counts', async () => {
  const meek = fakeMeek({ one: {} })
  const page = await paneOn(meek, 'one')
  // Several files are a new song, wherever they are dropped.
  await drop('Tide.mp3', 'karaoke.wav', 'memo.m4a')
  expect([page.adding.isForm.value, next(page)]).toEqual([true, ['pick another off-vocal']])
  expect(page.text()).toMatch(/karaoke\.wav ! this is other music than the original’s .*finish anyway/)
  expect(page.text()).toMatch(/Tide\.mp3 the singer is in this one .*memo\.m4a a voice alone/)
  await page.act('finish')
  expect(page.line.said.value.isWrong, 'only if you say so').toBe(true)

  // Another one for that lane takes the place of the wrong one, wherever its sound would put it.
  meek.calls.length = 0
  page.adding.tray.picker.value = (to) => void page.adding.tray.land([file('my own.mp3')], { to, isPicked: true })
  await page.press('pick another off-vocal')
  await settled()
  expect(meek.calls.splice(0), 'the old one goes once the new one is heard').toEqual(['hold 4 my own.mp3', 'say 4 off-vocal', 'leave 2'])
  await drop('karaoke 2.wav')
  await page.act('leave', 'karaoke 2.wav')
  await settled()
  expect([meek.calls.splice(0), next(page)]).toEqual([['hold 2 karaoke 2.wav', 'leave 2'], ['finish']])
  expect(page.text()).toContain('mix')

  // Three more are another song. Whoever leaves while it is made stays where they are, and its cover is made all the same.
  await drop('Kite.mp3', 'karaoke.wav', 'memo.m4a')
  page.line.act('finish', 'anyway')
  page.adding.close()
  await settled()
  expect([meek.calls[0], meek.calls.at(-1), page.session.selected.value]).toEqual(['empty', 'make Kite anyway', 'one'])
  expect([page.finish.mock.calls, page.finishAway.mock.calls.map(([{ name }, anyway]) => [name, anyway]), page.text().includes('Kite is ready')]).toEqual([[], [['Kite', true]], true])
})

it('one file after another on the same lane loses none, and one of no use never takes the place of a right one', async () => {
  const meek = fakeMeek({})
  const page = await paneOn(meek)
  const { tray } = page.adding
  const land = async (name: string, isPicked = false) => {
    await tray.land([file(name)], { to: 'off-vocal', isPicked })
    await settled()
    return tray.lanes.value.map((lane) => lane.file?.file)
  }
  await land('memo.m4a')
  await land('off.wav')
  expect([await land('Night Train.mp3'), next(page)]).toEqual([['Night Train.mp3', 'off.wav', 'memo.m4a'], ['finish']])
  for (const [name, isPicked] of [['photo.jpg', false], ['photo.jpg', true], ['karaoke.wav', false]] as const) {
    expect(await land(name, isPicked)).toEqual(['Night Train.mp3', 'off.wav', 'memo.m4a'])
    expect(page.text()).toMatch(new RegExp(`! ${name}: this `))
  }
  expect(await land('off 2.wav')).toEqual(['Night Train.mp3', 'off 2.wav', 'memo.m4a'])
})

it('the form says what a new take takes the place of and why a song isn’t made, and nothing in it stays for the next song', async () => {
  const meek = fakeMeek({ one: {}, two: {} })
  const page = await paneOn(meek, 'one')
  const row = page.session.songs.value.find(({ name }) => name === 'one')
  if (row) row.finished = { saved: false, no: 1 }
  await drop('one.mp3', 'same off.wav', 'memo.m4a')
  expect(page.text()).toMatch(/one more take of one .*isn’t saved yet, and this one takes its place\. your blocks start again from this one/)
  const { make } = meek.server
  meek.server.make = () => Promise.reject(new Refused('there is no room on the disk'))
  await page.act('finish')
  await settled()
  expect([page.line.said.value.text, next(page)]).toEqual(['finish  there is no room on the disk', ['finish']])
  expect(page.text()).toContain('! there is no room on the disk')
  meek.server.make = make

  // Another name makes it another song, and that name goes with its files. So do three that nobody finished.
  page.adding.tray.name.value = 'one slow'
  await settled()
  expect([page.adding.tray.title.value, page.adding.tray.known.value]).toEqual(['one slow', null])
  await page.escape()
  meek.calls.length = 0
  await drop('Tide.mp3', 'off.wav')
  expect([meek.calls[0], page.adding.tray.title.value, page.text().includes('only your voice is missing')]).toEqual(['empty', 'Tide', false])
  await page.act('start', 'over')
  await page.act('new', 'song Trial')
  expect(page.adding.tray.title.value).toBe('Trial')
  await page.escape()
  await page.act('new', 'song')
  expect(page.adding.tray.title.value).toBe('')
})

it('after a reload the cover that was being made is made, and another take only asks for your voice', async () => {
  const meek = fakeMeek({ 'Night Train': { check: { time: 'v1', input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } }, two: {} })
  const page = await paneOn(meek, 'two')
  page.opened.value = { kind: 'opening' }
  void goOn(page.form, { name: 'Night Train', anyway: false, isFinishing: true })
  await settled()
  expect([page.session.selected.value, page.text().includes('making your cover')]).toEqual(['Night Train', true])
  await blocks(page)
  expect([page.finish.mock.calls, page.adding.shown.value]).toEqual([[[false]], null])

  page.adding.open('finished')
  await page.act('another', 'take')
  await settled()
  expect([next(page), page.text().includes('for one more take of Night Train')]).toEqual([['pick your voice'], true])
  await page.escape()
  await settled()
  expect([page.adding.shown.value, meek.calls], 'the cross leads back, and the form keeps nothing of it').toEqual(['finished', ['again Night Train', 'empty']])
})
