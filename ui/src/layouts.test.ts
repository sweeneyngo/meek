import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { page } from './fake-page'
import { createLayouts } from './layouts'
import { isSame } from './rack'
import { createUndo } from './undo'

const saved = new Map<string, string>()
beforeEach(() => {
  installAudio(60)
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) })
})
afterEach(() => void vi.unstubAllGlobals())

it('a layout is the same after a reload, with an edge that was dragged and a pane that was turned', async () => {
  const rack = await harness().rack()
  const open = () => page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  const { type, layouts, line } = open()
  const bench = layouts.rows.value
  expect(line.keys.value.filter(({ key }) => /\d/.test(key)).map(({ text }) => text)).toEqual(['focus', 'review', 'console'])
  line.keys.value.find(({ key }) => key === '3')?.press()
  expect(line.said.value.text).toBe('layout review')
  const review = layouts.rows.value
  expect(line.keys.value.some(({ key }) => key === '3'), 'a key never undoes what was arranged').toBe(false)

  layouts.pull({ row: 0, column: 0 }, 0.5)
  expect(type('show console for against the original')).toBe('show console for against the original')
  expect(type('show song for block'), 'two that are both there change places').toBe('show song for block')
  layouts.pull({ row: 0, column: 1 }, 0.25)
  const mine = layouts.rows.value
  expect(layouts.panes.value).toEqual(['suggestions', 'song', 'console', 'block'])
  const [a = 0, b = 0, c = 0] = mine[0]?.columns.map(({ share }) => share) ?? []
  expect([a.toFixed(2), (b + c).toFixed(2), (c / b).toFixed(1)], 'an edge only moves the two beside it').toEqual(['1.45', '2.45', '3.0'])
  await nextTick()

  const again = open()
  expect([again.layouts.name.value, again.layouts.rows.value]).toEqual(['review', mine])
  again.type('layout bench')
  expect(again.layouts.rows.value, 'the others stay as they were').toEqual(bench)
  again.type('show console')
  expect(again.layouts.panes.value, 'it takes the place of the close up').toEqual(['chain', 'block', 'against the original', 'console', 'song'])
  again.type('layout review')
  expect(again.layouts.rows.value).toEqual(mine)
  expect(again.type('layout review')).toBe('layout review  as it comes')
  expect(again.layouts.rows.value).toEqual(review)

  expect(['show routes', 'show console for song for block', 'show console for pipe', 'layout look'].map(again.type)).toEqual([
    expect.stringMatching(/^! show: close up, in your DAW, /),
    expect.stringMatching(/^! show: there is suggestions, block, /),
    '! show: there is suggestions, block, against the original, song',
    '! layout: bench, focus, review, console',
  ])
  await nextTick()
  saved.set('meek layout review', 'suggestions | routes; song')
  expect(createLayouts(ref(false)).rows.value, 'one that can’t be read is as it comes').toEqual(review)
  expect(createLayouts(ref(true)).panes.value, 'one column on a narrow screen').toEqual(['chain', 'against the original', 'block', 'close up', 'song'])
})
