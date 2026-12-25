import { expect, it } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import drawing from '../../../docs/drawings/Readings.txt?raw'
import Readings, { part } from './Readings.vue'

const drawn: Component = Readings

it('draws the demo song’s twelve readings, and says each row as one sentence', async () => {
  expect(drawing.trimEnd()).toBe(`pane against the original\n  ${part.start}`)
  const given = part.read(part.start.replace('readings ', ''))
  expect(given).toHaveProperty('rows.length', 12)
  const markup = await renderToString(h(drawn, Object(given)))
  expect(markup).toContain('reverb: you none, original −17.9 dB, not close enough')
  expect(markup).toContain('decay: meek can’t tell, so go by ear')
  // Everything else in a row is for the eye.
  const cells = markup.match(/<li.*?<\/li>/gs)?.join('')
  expect(cells?.match(/<span(?![^>]*(aria-hidden|aloud|style=))/g)).toBeNull()
})
