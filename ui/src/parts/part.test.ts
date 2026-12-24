import { describe, expect, it } from 'vitest'
import { readChoices, writeChoices } from './part'

const names = (rest: string, about = false) => readChoices(rest, about)?.items.map(({ name }) => name)

describe('choices in a line', () => {
  it('take a ratio for a choice, not for a label', () => {
    expect(readChoices('ratio 2:1 [4:1] 8:1')).toMatchObject({ label: 'ratio', items: [{ name: '2:1', isOn: false }, { name: '4:1', isOn: true }, { name: '8:1', isOn: false }] })
    expect(writeChoices('ratio 2:1 [4:1] 8:1', '8:1')).toBe('ratio 2:1 4:1 [8:1]')
    expect(writeChoices('add comp 4:1 evens, gate 2:1 closes', 'gate', true)).toBe('add comp 4:1 evens, [gate] 2:1 closes')
    expect(readChoices('how hard: 2:1 [4:1]')).toMatchObject({ label: 'how hard', items: [{ name: '2:1' }, { name: '4:1' }] })
  })

  it('may have brackets in their names, or be one with several words', () => {
    expect(names('take a[1] b')).toEqual(['a[1]', 'b'])
    expect(names(writeChoices('take a[1] b', 'a[1]'))).toEqual(['a[1]', 'b'])
    expect(names('mode [close enough]')).toEqual(['close enough'])
    expect(writeChoices('mode [close enough] exact', 'exact')).toBe('mode close enough, [exact]')
  })

  it('stay what they were, whichever is picked, and only that one is chosen', () => {
    const lines: [string, boolean][] = [
      ['hear original [you] dry', false],
      ['how close: loose, [close enough], exact', false],
      ['a: b', false],
      ['x a[1] [b] c:d', false],
      ['blocks: comp evens out words, [gate] closes between words, eq', true],
    ]
    for (const [rest, about] of lines) {
      const before = readChoices(rest, about)
      expect(before).not.toBeNull()
      for (const { name } of before?.items ?? []) {
        const after = readChoices(writeChoices(rest, name, about), about)
        expect(after).toEqual({ label: before?.label, items: before?.items.map((one) => ({ ...one, isOn: one.name === name })) })
      }
    }
  })

  it('are only read when every pick can be written down again', () => {
    const lost: [string, boolean][] = [
      // The name of a block ends at its first space, so this one is lost as soon as another is picked.
      ['add a block: [pre delay] moves the tail, gate closes', true],
      ['mode [a, b] c', false],
      ['mode: [off, on], auto', false],
      ['time: 1,5 [2,0]', false],
      ['x a [b c', false],
      ['x [] a', false],
      ['x [b:] c', false],
      // Two of the same name would both be chosen.
      ['gain: 1 s [2] s', false],
      ['x a [b] [c]', false],
    ]
    expect(lost.filter(([rest, about]) => readChoices(rest, about) !== null)).toEqual([])
    expect(lost.map(([rest, about]) => writeChoices(rest, 'gate', about))).toEqual(lost.map(([rest]) => rest))
  })

  it('need a label and something to choose', () => {
    expect(['', 'hear', 'hear:', ': a b', 'hear ,'].map((rest) => readChoices(rest))).toEqual([null, null, null, null, null])
    expect(writeChoices('hear', 'x')).toBe('hear')
  })
})
