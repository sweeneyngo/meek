import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import icon from '../../../docs/logo/icon.svg?raw'
import { type Drawn, TAKEN, afterPick, readDrawing } from './drawing'
import { PARTS } from './library'
import DrawnLines from './page/DrawnLines.vue'

const page: Component = DrawnLines
const html = (text: string) => renderToString(h(page, { lines: readDrawing(text).drawn }))
const all = (drawn: readonly Drawn[]): Drawn[] => drawn.flatMap((line) => [line, ...all(line.inside)])

beforeAll(() => void vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }))
afterAll(() => void vi.unstubAllGlobals())

it('the library has the nine it starts with', () => {
  expect([...PARTS.values()].map(({ name }) => name)).toEqual(expect.arrayContaining(['Look', 'Picture', 'ThemeTile', 'TypeTile', 'Pane', 'Button', 'Words', 'Select', 'Menu']))
})

it('no part is called what a line already means', () => {
  expect([...PARTS.keys()].filter((word) => TAKEN.includes(word))).toEqual([])
})

describe.each([...PARTS])('%s', (word, { about, start, read, write }) => {
  it('says what it is for and shows itself in lines that work', async () => {
    expect(about).toMatch(/^\p{Lu}.*\.$/u)
    const { drawn, wrong } = readDrawing(start)
    expect(wrong).toEqual([])
    expect(all(drawn).map((line) => line.word)).toContain(word)
    expect(await html(start)).not.toMatch(/undefined|NaN|\[object/)
  })

  it('answers a line it can’t read with one that works', () => {
    const hint = read('')
    expect(typeof hint).toBe('string')
    expect(readDrawing(String(hint)).wrong).toEqual([])
  })

  it.runIf(write)('writes down what was picked, and draws that again', () => {
    for (const line of all(readDrawing(start).drawn).filter((one) => one.word === word)) {
      const { items, modelValue } = line.given
      const choices = Array.isArray(items) ? items.map((item: unknown) => (typeof item === 'object' && item !== null && 'name' in item ? item.name : item)) : [modelValue !== true]
      for (const picked of choices) {
        const again = all(readDrawing(afterPick(start, line, picked)).drawn).find(({ at }) => at === line.at)
        expect(again?.given['modelValue']).toBe(picked)
        expect(JSON.stringify(again?.given['items'] ?? null).replace(/"isOn":\w+/g, '')).toBe(JSON.stringify(items ?? null).replace(/"isOn":\w+/g, ''))
      }
    }
  })
})

it('the logo is the same star as in the browser tab', async () => {
  const half = /id="half" d="([^"]+)"/.exec(icon)?.[1] ?? 'no star'
  expect((await html('logo star')).split(half)).toHaveLength(3)
})

it('puts what is further in inside its pane', async () => {
  const drawn = await html('pane one\n  words hear original [you] dry\nnote <b>after</b>')
  expect(drawn).toMatch(/<section[^>]*aria-label="one".*hear.*<\/section>.*&lt;b&gt;after/s)
  expect(drawn).toMatch(/aria-pressed="true"[^>]*>you</)
})
