import { afterAll, beforeAll, expect, it, vi } from 'vitest'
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
  page.adding.tray.picker.value = (to) => void page.adding.tray.land([file('my own.mp3')], to, true)
  await page.press('pick another off-vocal')
  await settled()
  expect(meek.calls.splice(0)).toEqual(['hold 2 my own.mp3', 'say 2 off-vocal'])
  await drop('karaoke 2.wav')
  await page.act('leave', 'karaoke 2.wav')
  await settled()
  expect([meek.calls.splice(0), next(page)]).toEqual([['hold 4 karaoke 2.wav', 'leave 4'], ['finish']])
  expect(page.text()).toContain('mix')

  // Three more are another song. Whoever leaves while it is made stays where they are.
  await drop('Kite.mp3', 'karaoke.wav', 'memo.m4a')
  page.line.act('finish', 'anyway')
  page.adding.close()
  await settled()
  expect([meek.calls[0], meek.calls.at(-1), page.session.selected.value]).toEqual(['empty', 'make Kite anyway', 'one'])
  expect([page.finish.mock.calls, page.text().includes('Kite is ready')]).toEqual([[], true])
})
