import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { page } from './fake-page'
import { createLayouts, whereItWent } from './layouts'
import LookPane from './LookPane.vue'
import { isSame } from './rack'
import { createUndo } from './undo'

const saved = new Map<string, string>()
beforeEach(() => {
  saved.clear()
  installAudio(60)
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) })
})
afterEach(() => void vi.unstubAllGlobals())

it('a layout is the same after a reload, with an edge that was dragged and a pane that was turned', async () => {
  const rack = await harness().rack()
  const open = () => page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  const { type, layouts, line } = open()
  const bench = layouts.rows.value
  expect(line.keys.value.filter(({ key }) => /\d/.test(key)).map(({ text }) => text)).toEqual(['focus', 'review', 'console', 'look'])
  line.keys.value.find(({ key }) => key === '3')?.press()
  expect(line.said.value.text).toBe('layout review')
  const review = layouts.rows.value
  expect(line.keys.value.some(({ key }) => key === '3'), 'a key never undoes what was arranged').toBe(false)

  layouts.pull({ row: 0, column: 0 }, 0.5)
  expect(type('show console for against the original')).toBe('show console for against the original')
  expect(type('show song for block'), 'two that are both there change places').toBe('show song for block')
  layouts.pull({ row: 0, column: 1 }, 0.25)
  const mine = layouts.rows.value
  expect(layouts.panes.value).toEqual(['suggestions', 'song', 'console', 'takes', 'block'])
  const [a = 0, b = 0, c = 0] = mine[0]?.columns.map(({ share }) => share) ?? []
  expect([a, b + c, Math.round(c / b)], 'an edge only moves the two beside it').toEqual([1.475, 2.475, 3])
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

  expect(['show routes', 'show console for song for block', 'show console for pipe', 'layout library'].map(again.type)).toEqual([
    expect.stringMatching(/^! show: close up, in your DAW, /),
    expect.stringMatching(/^! show: there is suggestions, block, /),
    '! show: there is suggestions, block, against the original, takes, song',
    '! layout: bench, focus, review, console, look',
  ])
  await nextTick()
  saved.set('meek layout review', 'suggestions | routes; song')
  expect(createLayouts(ref(false)).rows.value, 'one that can’t be read is as it comes').toEqual(review)
  expect(createLayouts(ref(true)).panes.value, 'one pane at a time on a narrow screen').toEqual(['chain'])
})

it('dither is reached by look and by typing, and look leads back to where you were', async () => {
  const rack = await harness().rack()
  const { type, layouts, line, look } = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
  type('layout review')
  const review = layouts.rows.value
  expect([type('look'), layouts.panes.value]).toEqual(['look', ['chain', 'color', 'type', 'block']])
  const drawn = await renderToString(h(LookPane, { what: 'type', line }))
  expect(['pixel', 'code', 'bayer', 'noise', '5'].filter((name) => !drawn.includes(`>${name}<`))).toEqual([])
  expect([type('dither noise'), look.dither.value]).toEqual(['dither noise', 'noise'])
  line.keys.value.find(({ key }) => key === '6')?.press()
  expect([line.said.value.text, layouts.name.value, layouts.rows.value]).toEqual(['look  off', 'review', review])
  type('look')
  expect([type('show in your DAW'), layouts.name.value, layouts.panes.value.includes('in your DAW')], 'a pane goes where you work').toEqual(['show in your DAW', 'review', true])
  type('look')
  expect(layouts.panes.value, 'and the themes stay').toEqual(['chain', 'color', 'type', 'block'])
  await nextTick()
  expect(createLayouts(ref(false)).name.value, 'a reload is back at work').toBe('review')

  const empty = page({ kind: 'empty' }, [], null)
  expect(['layout focus', 'layout look'].map(empty.type), 'colors need no song').toEqual([expect.stringMatching(/^! layout: /), 'layout look'])
  expect(empty.layouts.isLook.value).toBe(true)
})

it('whoever chose a look or a layout before is told once where that went, and nobody else', async () => {
  const told = async () => {
    const said = whereItWent()
    await nextTick()
    return said
  }
  const isNew = await told()
  saved.set('meek dither', 'lines')
  expect([isNew, await told()], 'somebody new, who chooses one after that').toEqual([null, null])
  saved.delete('meek look is behind its word')
  expect([await told(), await told()]).toEqual([expect.stringMatching(/^look {2}/), null])
})
