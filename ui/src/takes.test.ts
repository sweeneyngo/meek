import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { draws, mounted } from './fake-dom'
import { page } from './fake-page'
import { report, song } from './fixtures'
import Rows from './parts/Rows.vue'
import rowsText from './parts/Rows.vue?raw'
import { isSame } from './rack'
import { createTakes } from './takes'
import TakesPane from './TakesPane.vue'
import paneText from './TakesPane.vue?raw'
import type { Report, Song, Take } from './types'
import { createUndo } from './undo'

afterEach(() => void vi.unstubAllGlobals())

/** A reading meek can't tell this time. */
const unsure = (r: Report, key: string): Report => ({ ...r, space: r.space.map((row) => (row.key === key ? { ...row, status: 'unknown' } : row)) })
const take = (n: number, one: Report): Take => ({ n, time: '2026-12-20T10:00:00Z', report: one })
const three = [
  take(1, report({ presence_p10: -3, sib_peak: 4, tail_rt60: 6 })),
  take(2, unsure(report({ presence_p10: -2, sib_peak: 4, level: 2 }), 'tail_rt60')),
  take(3, report({ level: 1 })),
]

/** Every row, as it is read. */
const said = (takes: ReturnType<typeof createTakes>) => takes.list.value.map(({ off, since }) => `${off} off, ${since}`)

it('says for each check what was off, by how much, and whether that came closer', () => {
  const now = ref<Song | null>(song('Night train', { takes: three }))
  const takes = createTakes(now)
  // The numbers at the end of the rows always add up. The decay that was off and that meek can't tell in take 2 may only look closer.
  expect(said(takes)).toEqual(['3 off, the first', '3 off, as many as take 1, 1 by ear', '1 off, 2 fewer than take 2'])
  expect(takes.shown.value, 'none is open at first').toBeUndefined()
  takes.look(3)
  expect(takes.shown.value?.rows.map((row) => `${row.label}: ${row.now}, was ${row.was}`)).toEqual([
    'presence: close enough, was 2.0 dB under',
    'esses: close enough, was 4.0 dB over',
    'level: 1.0 dB over, was 2.0 dB over',
  ])
  takes.look(2)
  expect(takes.shown.value?.rows.find(({ label }) => label === 'decay')).toEqual({ label: 'decay', now: 'by ear', was: '6.00 s over' })
  // A new check closes it.
  now.value = song('Night train', { takes: [...three, take(4, report())] })
  expect(takes.shown.value).toBeUndefined()
  // One that is missing is no take to compare with. And the oldest that came is not the first unless it is take 1.
  now.value = song('Night train', { takes: three.filter(({ n }) => n !== 2) })
  expect(said(takes)[1]).toBe('1 off, 2 fewer than take 1')
  now.value = song('Night train', { takes: three.slice(1) })
  expect(said(takes)[0]).toBe('3 off, ')
  // The demo has its one check and no list of them.
  now.value = song('Demo song', { report: report({ level: 1 }) })
  expect(said(takes)).toEqual(['1 off, the first'])
})

it('gives a number only to a take that became a song, and calls any other by its time', () => {
  const at = (n: number, time: string) => ({ ...take(n, report({ level: n })), time })
  const old = '2026-01-05T10:00:10Z'
  const checks = [at(4, old), at(5, '2026-01-05T10:00:40Z'), at(6, '2026-01-06T10:00:00Z'), at(7, '2026-01-07T10:00:00Z')]
  const p = page({ kind: 'song', song: song('Night train', { takes: checks, numbered: ['2026-01-01T10:00:00Z', '2026-01-06T10:00:00Z'] }) })
  const names = () => p.takes.list.value.map(({ name }) => name)
  const [first = ''] = names()
  expect(first).toMatch(/^\d+ jan \d\d:00$/)
  // Two within a minute are still two, and each can be typed.
  expect(names().slice(1, 3)).toEqual([`${first} (2)`, '2'])
  expect(said(p.takes).slice(1)).toEqual(['1 off, as many as before', '1 off, as many as before', '1 off, as many as take 2'])
  p.type(`take ${first} (2)`)
  expect([p.takes.shown.value?.n, p.takes.shown.value?.before, p.type('take 5').startsWith(`! take: there is take ${first}, `)]).toEqual([5, first, true])
})

it('opens an earlier check by its number and closes what is in its way, but never your vocal', async () => {
  installAudio(60)
  const rack = await harness().rack()
  const twelve = Array.from({ length: 12 }, (_, i) => take(i + 4, report({ level: i })))
  const p = page({ kind: 'song', song: song('Night train', { takes: twelve }) }, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  const close = vi.spyOn(p.adding, 'close')
  // In `bench` they stand under your vocal, and `review` has a pane of them.
  expect(p.type('take 5')).toBe('take 5  1 off')
  expect([p.went.value.splice(0), close.mock.calls.length]).toEqual([['vocal'], 0])
  p.layouts.pick('review')
  p.adding.shown.value = 'songs'
  // A line that a press left can be typed again.
  expect(p.type('take 5  1 off')).toBe('take 5  1 off')
  expect([p.went.value, close.mock.calls.length]).toEqual([[], 1])
  p.adding.shown.value = 'vocal'
  // The wide digits of a Japanese keyboard are the same number.
  p.type('take ６')
  expect([p.went.value, close.mock.calls.length]).toEqual([[], 1])
  // Take 1 is no longer there, and it is not take 10.
  expect(p.type('take 1')).toBe('! take: there is take 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15')
  expect([p.takes.shown.value?.n, p.type('take off'), p.takes.shown.value]).toEqual([6, 'take off', undefined])
  p.view.value = { kind: 'loading' }
  expect(p.type('take 5')).toBe('! take: wait for the song to load')
})

it('a press on a row opens it, the newest on top, and a press on the open one closes it', async () => {
  draws([TakesPane, paneText], [Rows, rowsText])
  const takes = createTakes(ref(song('Night train', { takes: three })))
  const onAct = vi.fn()
  const pane = mounted(TakesPane, { takes, onAct })
  const rows = () => pane.tagged('button')
  expect(rows().map((one) => one.on['aria-pressed'])).toEqual([false, false, false])
  await pane.fire(rows()[0], 'onClick')
  takes.look(3)
  await nextTick()
  // What was off in it stands right under its row.
  expect(pane.text()).toMatch(/take 3 2 fewer than take 2, .* 1 off off take 3 take 2 presence .* take 2 as many/)
  await pane.fire(rows()[0], 'onClick')
  expect(onAct.mock.calls).toEqual([['take', '3'], ['take', 'off']])
})
