import { expect, it } from 'vitest'
import { deferred, tick } from './fixtures'
import { createRecord } from './record'

it('the record has a line for each thing that was done, and what came of it, however late', async () => {
  const { entries, add } = createRecord()
  const lines = () => entries.value.map(({ text, came, isWrong, times }) => `${isWrong ? '! ' : ''}${text}${came && ` | ${came}`}${times ? ` | ${times} times` : ''}`)
  const matched = deferred<string | null>()
  add('match', { done: matched.promise })
  add('comp ratio 2', { done: 'comp  ratio 4.0:1 → 2.0:1' })
  add('hear original', undefined)
  add('comp ratio 3', { done: 'comp  ratio 4.0:1 → 3.0:1' }, 'more')
  add('comp ratio 99', 'ratio 1.0:1 to 12.0:1')
  for (const at of ['go 5', 'go 6', 'go 7']) add(at, undefined, 'passing')
  for (let i = 0; i < 300; i++) add('go +5', undefined)
  matched.resolve('match  set verb send off → -11.0 dB')
  await tick()
  expect(lines()).toEqual(['match | set verb send off → -11.0 dB', 'comp ratio 3 | ratio 4.0:1 → 3.0:1', 'hear original', '! comp ratio 99 | ratio 1.0:1 to 12.0:1', 'go 7', 'go +5 | 300 times'])
  for (let i = 0; i < 300; i++) add(`dots ${i}`, undefined)
  expect([lines().length, lines().at(-1)]).toEqual([200, 'dots 299'])
})
