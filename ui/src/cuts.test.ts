import { expect, it } from 'vitest'
import { BYPASS } from './desk'
import { harness, settle } from './fake-brain'
import { report } from './fixtures'
import type { Rack } from './rack'
import type { Band, Settings } from './types'

const band = (kind: Band['kind'], freq: number, gain = 0): Band => ({ kind, freq, gain, bw: 1 })
const [high, low, shelf] = [band('high cut', 3170), band('low cut', 600), band('high shelf', 5000, -9)]
const eq = [high, low]
const goal = { ...BYPASS, eq }

/** What core would still add. In the numbers that the cuts leave, the lows are always furthest off. */
const missing = (bands: Band[]) => report({}, { tone: { ...report().tone, fit: { top_hz: 16000, before: 9, after: 2, bands, by_band: [[200, -5]] } } })
const word = (r: Rack) => r.words.value.eq.word
async function turned(rack: Rack, bands: Band[]) {
  rack.turn({ ...rack.desk.value, eq: bands }, 'eq')
  await settle()
  return word(rack)
}

it('cuts off what the original has none of, and never calls it a match or close without that', async () => {
  const h = harness({ goal, measure: (s) => missing(s.eq.some(({ kind }) => kind === 'high cut') ? [] : eq) })
  const rack = await h.rack()
  expect([h.sent, word(rack)]).toEqual([[BYPASS], 'Harsh'])
  await rack.fix('eq')
  await settle()
  expect([h.sent.at(-1)?.eq, word(rack)]).toEqual([eq, 'Match'])
  const said = []
  for (const lows of [[], [band('low cut', 80)], [band('bell', 300, -8)], [band('low shelf', 700, -12)]]) said.push([await turned(rack, [high, ...lows]), rack.fits('eq')])
  expect(said, 'core has nothing to say about the lows once the high cut is there').toEqual([['Muddy', true], ['Muddy', true], ['Muddy', true], ['Match', false]])
  const never = await harness({ goal, measure: () => missing(eq) }).rack()
  await never.fix('eq')
  await settle()
  expect([word(never), never.fits('eq')]).toEqual(['Harsh', false])
})

it('says where such an EQ differs most from meek’s, also once meek’s has moved', async () => {
  const measure = (s: Settings) => missing(s.eq.length === 0 ? eq : [shelf])
  const rack = await harness({ goal, measure }).rack()
  const said = []
  for (const bands of [[band('low cut', 1300)], [band('high cut', 3200), low], [band('high cut', 8000), low], [band('high cut', 3190), low, band('bell', 2000, -12)], eq]) said.push(await turned(rack, bands))
  expect(said, 'where the two are the same, core has the word').toEqual(['Harsh', 'Harsh', 'Harsh', 'Hollow', 'Thin'])

  const moved = await harness({ goal, measure, solve: async (s) => ({ ...s, eq: [band('high cut', 2800), low] }) }).rack()
  await moved.fix('eq')
  moved.turn({ ...moved.desk.value, comp: { threshold: -40, ratio: 8 } }, 'comp')
  await settle()
  expect(word(moved), 'with that compressor meek’s high cut is lower, so yours is too high').toBe('Harsh')
})
