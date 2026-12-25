import { describe, expect, it } from 'vitest'
import { type Component, computed, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { type Line, createLine } from '../line'
import CommandLine, { drawnLine } from './CommandLine.vue'
import KeyHint from './KeyHint.vue'

const strip: Component = CommandLine
const hint: Component = KeyHint
const html = (line: Line) => renderToString(h(strip, { line }, { default: () => h(hint, { name: '/', text: 'command' }) }))
const words = (text: string) => text.replace(/<[^>]*>/g, ' ').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replace(/\s+/g, ' ').trim()
const names = ['ice', 'a <b> name', 'アンバー']
const lineOf = () => createLine([{ verb: 'theme', takes: '<name>', about: 'colors', choices: () => names.map((name) => ({ name, about: `like ${name}` })), run: (name) => (names.includes(name) ? undefined : 'ice') }, { verb: 'go', takes: '<time>', about: 'a time', run: () => undefined }])
/** What an attribute says, of the first tag that has all of this in it. */
const tag = (text: string, has: string) => (text.match(/<[^>]+>/g) ?? []).find((one) => one.includes(has)) ?? ''
const value = (text: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(text)?.[1]
/** What a screen reader says by itself: the answer to the last command, and what to write. */
const aloud = (text: string) => [...text.matchAll(/role="status"[^>]*>(.*?)<\/p>/g)].map(([, inside = '']) => words(inside))

describe('the last line of the screen', () => {
  it('asks for a command until there was one, and then shows the last', async () => {
    const line = lineOf()
    expect(words(await html(line))).toBe('> type a command _ / command')
    line.act('theme', 'ice')
    const drawn = await html(line)
    expect(words(drawn)).toBe('> theme ice _ / command theme ice')
    expect(tag(drawn, 'role="status"'), 'and says it aloud').not.toBe('')
    expect(value(tag(drawn, 'class="last'), 'aria-label'), 'for who presses it by voice').toBe('Type a command, theme ice')
  })

  it('marks a command that was refused, also for who can’t see the color', async () => {
    const line = lineOf()
    line.act('theme', 'beige')
    expect(words(await html(line))).toBe('! theme: ice _ / command refused, theme: ice')
  })

  it('is a field with a list to a screen reader, and says which row is lit', async () => {
    const line = lineOf()
    line.open('theme ')
    line.light(1)
    const drawn = await html(line)
    const field = tag(drawn, 'role="combobox"')
    expect([value(field, 'aria-expanded'), value(field, 'aria-autocomplete')]).toEqual(['true', 'list'])
    expect(value(field, 'aria-controls')).toBe(value(tag(drawn, 'role="listbox"'), 'id'))
    const lit = tag(drawn, 'aria-selected="true"')
    expect(value(field, 'aria-activedescendant')).toBe(value(lit, 'id'))
    expect(words(drawn.slice(drawn.indexOf(lit))), 'names are text, whatever is in them').toMatch(/^theme a <b> name like a <b> name/)
    expect((drawn.match(/role="option"/g) ?? []).length).toBe(3)
  })

  it('has no list where nothing fits, and a row that only helps can’t be picked', async () => {
    const line = lineOf()
    line.open('nothing')
    const empty = await html(line)
    expect([value(tag(empty, 'role="combobox"'), 'aria-expanded'), tag(empty, 'aria-controls'), tag(empty, 'aria-activedescendant'), tag(empty, 'role="listbox"')]).toEqual(['false', '', '', ''])
    line.open('go 1')
    const help = await html(line)
    expect([value(tag(help, 'role="option"'), 'aria-disabled'), tag(help, 'aria-activedescendant')]).toEqual(['true', ''])
  })

  it('says what to write aloud, because a row that only helps is never the lit one', async () => {
    const line = lineOf()
    line.act('theme', 'ice')
    line.open('go ')
    expect(aloud(await html(line))).toEqual(['theme ice', 'a time'])
    line.open('theme ')
    expect(aloud(await html(line)), 'and leaves the rows that can be lit to the list').toEqual(['theme ice', ''])
  })
})

describe('drawn from a line of text', () => {
  const line = (rest: string) => {
    const read = drawnLine(rest)
    return typeof read === 'string' ? null : read.line
  }
  const at = (rest: string) => {
    const drawn = line(rest)
    return drawn && { typed: drawn.typed.value, said: drawn.said.value, lit: drawn.hints.value[drawn.lit.value]?.text }
  }

  it('is open to pick from, closed, or refused', () => {
    expect(at('theme: signal warm black, [amber] one amber tube')).toEqual({ typed: 'theme ', said: { text: '', isWrong: false }, lit: 'theme amber' })
    expect(at('hear original')).toEqual({ typed: null, said: { text: 'hear original', isWrong: false }, lit: undefined })
    expect(at('! hear: original, you')).toEqual({ typed: null, said: { text: 'hear: original, you', isWrong: true }, lit: undefined })
  })

  it('works, and remembers what was picked', () => {
    const drawn = line('theme: signal, [amber] one amber tube')
    drawn?.act('theme', 'signal')
    drawn?.open('theme ')
    expect(drawn?.hints.value[drawn.lit.value]?.text).toBe('theme signal')
    const closed = line('hear original')
    closed?.act('hear', 'you')
    expect(closed?.said.value).toEqual({ text: 'hear you', isWrong: false })
  })

  it('stays the same line while someone uses it, although the page would draw it again', () => {
    const drawing = computed(() => line('Theme: signal, [amber] one amber tube'))
    const drawn = drawing.value
    drawn?.light(0)
    expect(drawing.value).toBe(drawn)
    drawn?.press({ key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 })
    expect([drawing.value === drawn, drawn?.said.value.text]).toEqual([true, 'theme signal'])
  })

  it('says how to write one that can’t be drawn', () => {
    for (const rest of ['', 'how close: loose, exact', 'theme: [a, b']) expect(line(rest), rest).toBeNull()
  })
})
