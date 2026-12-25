import { expect, it } from 'vitest'
import { ref } from 'vue'
import { page } from './fake-page'
import { report, song } from './fixtures'
import { createTakes } from './takes'
import type { Report, Song, Take } from './types'

/** A reading meek can't tell this time. */
const unsure = (r: Report, key: string): Report => ({ ...r, space: r.space.map((row) => (row.key === key ? { ...row, status: 'unknown' } : row)) })
const take = (n: number, one: Report): Take => ({ n, time: `2026-12-2${n}T10:00:00Z`, report: one })
const three = [
  take(1, report({ presence_p10: -3, sib_peak: 4, tail_rt60: 6 })),
  take(2, unsure(report({ presence_p10: -2, sib_peak: 4, level: 2 }), 'tail_rt60')),
  take(3, report({ level: 1 })),
]

it('says for each check what was off, by how much, and whether that came closer', () => {
  const now = ref<Song | null>(song('Night train', { takes: three, report: three[2]?.report ?? null }))
  const takes = createTakes(now)
  // The decay that meek can't tell in take 2 is no reading that came closer. Three off before and three now, so the line says why it has one more.
  expect(takes.list.value.map(({ off, since }) => `${off} off, ${since}`)).toEqual(['3 off, the first', '3 off, 1 more off than take 1, not counting 1 by ear', '1 off, 2 fewer off than take 2'])
  expect(takes.shown.value?.rows.map((row) => `${row.label}: ${row.now}, was ${row.was}`)).toEqual([
    'presence: close enough, was 2.0 dB under',
    'esses: close enough, was 4.0 dB over',
    'level: 1.0 dB over, was 2.0 dB over',
  ])
  takes.look(2)
  expect(takes.shown.value?.rows.find(({ label }) => label === 'decay')).toEqual({ label: 'decay', now: 'by ear', was: '6.00 s over' })
  // With a new check you are back at the last one.
  now.value = song('Night train', { takes: [...three, take(4, report())] })
  expect([takes.shown.value?.n, takes.shown.value?.off]).toEqual([4, 0])
  // The oldest one that came is not the first unless it is take 1.
  now.value = song('Night train', { takes: three.slice(1) })
  expect(takes.list.value[0]?.since).toBe('')
})

it('looks at an earlier check by its number, under your vocal where there is no pane for it', () => {
  const p = page({ kind: 'song', song: song('Night train', { takes: three }) })
  // `review` has a pane of them, and with no blocks none of its panes is drawn.
  p.layouts.pick('review')
  expect(p.type('take 2')).toBe('take 2  3 off, 1 more off than take 1, not counting 1 by ear')
  // With your vocal open it isn't opened again, which would take the focus off the row you pressed.
  p.adding.shown.value = 'vocal'
  p.type('take 1')
  expect(p.went.value).toEqual(['vocal'])
  expect(p.type('take 9')).toBe('! take: there is take 1, 2, 3')
})
