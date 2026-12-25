import { describe, expect, it } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import drawing from '../../../docs/drawings/Readings.txt?raw'
import Readings, { part } from './Readings.vue'

const drawn: Component = Readings
const html = (rest: string) => renderToString(h(drawn, Object(part.read(rest))))

describe('readings, drawn', () => {
  it('reads a row with two numbers, with one, and by ear', () => {
    expect(part.read('decay 0.90 1.80 s, tone 3 dB, [level] -15.3 -15.3 dB, reverb width by ear, delay none 370 ms')).toMatchObject({ rows: [
      { label: 'decay', yours: '0.90', theirs: '1.80', unit: 's', lean: -0.5, status: 'fix' },
      { label: 'tone', yours: '3', theirs: '', lean: 0.25, status: 'fix' },
      { label: 'level', yours: '−15.3', theirs: '−15.3', lean: 0, status: 'ok' },
      { label: 'reverb width', yours: '', lean: null, status: 'unknown' },
      { label: 'delay', yours: 'none', theirs: '370', lean: -1, status: 'fix' },
    ] })
  })

  it('answers what it can’t read with a line that works', () => {
    const hint = part.read('')
    for (const wrong of ['level', 'level loud dB', 'level 1 2 volts', 'level 1 2 dB,']) expect(part.read(wrong)).toBe(hint)
    expect(part.read(String(hint).replace('readings ', ''))).toHaveProperty('rows.length', 3)
  })

  it('counts what is off, and says each row once to a screen reader', async () => {
    const markup = await html('evenness 4.1 1.7 dB, [width] -12 -12 dB, decay by ear')
    expect(markup).toContain('aria-label="you against the original, 1 off"')
    expect(markup).toContain('evenness: you 4.1 dB, original 1.7 dB, not close enough')
    expect(markup).toContain('decay: meek can’t tell, so go by ear')
    // Everything else in a row is for the eye.
    const cells = markup.match(/<li.*?<\/li>/gs)?.join('').match(/<span(?![^>]*(aria-hidden|aloud|style=))/g)
    expect(cells).toBeNull()
  })

  it('shows twelve readings of the demo song on the parts page, and in its picture', () => {
    expect(drawing.trimEnd()).toBe(`pane against the original\n  ${part.start}`)
    expect(part.read(part.start.replace('readings ', ''))).toHaveProperty('rows.length', 12)
  })
})
