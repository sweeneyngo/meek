import { expect, it } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import drawing from '../../../docs/drawings/Readings.txt?raw'
import { readDrawing } from './drawing'
import Readings, { part } from './Readings.vue'

const drawn: Component = Readings

it('draws the demo song’s twelve readings, and says each row as one sentence', async () => {
  const picture = readDrawing(drawing)
  expect(picture.wrong).toEqual([])
  expect(picture.drawn[0]?.inside[0]?.given).toHaveProperty('rows.length', 12)
  const markup = await renderToString(h(drawn, Object(part.read('evenness 4.1 1.7 dB, decay by ear, swing 3.0 3.0 dB a line sticks out'))))
  expect(markup).toContain('aria-label="you against the original, 2 off"')
  expect(markup).toContain('evenness: you 4.1 dB, original 1.7 dB, not close enough')
  expect(markup).toContain('decay: meek can’t tell, so go by ear')
  expect(markup).toContain('swing: you 3.0 dB, original 3.0 dB, a line sticks out, not close enough')
})
