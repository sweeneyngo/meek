import { describe, expect, it } from 'vitest'
import { type Drawn, afterPick, readDrawing } from './drawing'

const shape = (drawn: readonly Drawn[]): unknown[] => drawn.map(({ word, rest, inside }) => (inside.length > 0 ? [`${word} ${rest}`.trim(), shape(inside)] : `${word} ${rest}`.trim()))
/** The line that draws a word, wherever it is. */
const find = (drawn: readonly Drawn[], word: string): Drawn | undefined => drawn.find((line) => line.word === word) ?? drawn.map((line) => find(line.inside, word)).find((line) => line !== undefined)

function pick(text: string, word: string, picked: unknown) {
  const line = find(readDrawing(text).drawn, word)
  return line ? afterPick(text, line, picked) : `there is no ${word}`
}

describe('a drawing', () => {
  it('puts lines that are further in inside the one before', () => {
    const { drawn, wrong } = readDrawing('row\n  pane one\n    button match\n    words hear a [b]\n  pane two\nnote after')
    expect(wrong).toEqual([])
    expect(shape(drawn)).toEqual([['row', [['pane one', ['button match', 'words hear a [b]']], 'pane two']], 'note after'])
  })

  it('takes any step inwards, and skips empty lines and remarks', () => {
    const { drawn, wrong } = readDrawing('pane one\n\n  # to try\n      button match\n   button undo\n')
    expect(wrong).toEqual([])
    expect(shape(drawn)).toEqual([['pane one', ['button match', 'button undo']]])
  })

  it('wears a theme and a pair of typefaces as a whole', () => {
    expect(readDrawing('theme amber\nfont terminal\nbutton match')).toMatchObject({ theme: 'amber', faces: 'terminal', wrong: [], drawn: [{ word: 'button' }] })
  })

  it('says which line is wrong and what works, and draws the rest', () => {
    const { drawn, wrong } = readDrawing('kob ratio 4\nwords hear\nbutton match\ntheme beige\nlook amber comic')
    expect(shape(drawn)).toEqual(['button match'])
    expect(wrong).toEqual([
      expect.stringMatching(/^line 1: no part called "kob"\. There are .*words.*row, note$/),
      'line 2: try "words hear original [you] dry"',
      expect.stringMatching(/^line 4: theme signal, darkroom, .*lcd$/),
      'line 5: try "look amber terminal"',
    ])
  })

  it('has something chosen in a list even if the line says nothing, and one look for each line', () => {
    expect(readDrawing('select theme signal amber').drawn[0]?.given['modelValue']).toBe('signal')
    expect(readDrawing('look amber terminal ice').wrong).toEqual(['line 1: try "look amber terminal"'])
  })

  it('says so when a part can’t hold the lines under it', () => {
    const { drawn, wrong } = readDrawing('button match\n  button undo\nbutton undo')
    expect(shape(drawn)).toEqual(['button match', 'button undo'])
    expect(wrong).toEqual(['line 2: button holds no other lines'])
  })
})

describe('a change by hand', () => {
  it('moves the brackets, and leaves every other line and its step alone', () => {
    const text = 'pane one\n  # mine\n  words hear original [you] dry\n  button match'
    expect(pick(text, 'words', 'dry')).toBe('pane one\n  # mine\n  words hear original you [dry]\n  button match')
  })

  it('keeps commas where a choice has several words', () => {
    expect(pick('words how close: loose, [close enough], exact', 'words', 'exact')).toBe('words how close: loose, close enough, [exact]')
    expect(pick('menu blocks: comp evens out words, gate closes between words', 'menu', 'gate')).toBe('menu blocks: comp evens out words, [gate] closes between words')
  })

  it('writes exactly what was there, whatever the signs', () => {
    expect(pick('words price: $$5, [$$10]', 'words', '$$5')).toBe('words price: [$$5], $$10')
  })

  it('turns a tile on and off', () => {
    expect(pick('themetile amber', 'themetile', true)).toBe('themetile [amber]')
    expect(pick('typetile [pixel]', 'typetile', false)).toBe('typetile pixel')
  })

  it('does nothing to a part that has nothing to pick', () => {
    expect(pick('button match', 'button', 'x')).toBe('button match')
  })
})
