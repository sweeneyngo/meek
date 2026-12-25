import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { type Daw, PANELS } from './daw'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { page } from './fake-page'
import MixerPane from './MixerPane.vue'
import { isSame } from './rack'
import type { Unit } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
// There is no screen to measure here, so the mixer is the list a phone gets: every plug-in at once.
vi.mock('./size', () => ({ useSize: () => ref({ w: 0, h: 0 }) }))
afterEach(() => void vi.unstubAllGlobals())

describe('the mixer on the page', () => {
  it('has the numbers daw.ts gives for what is heard, in the DAW you name, as settings are typed', async () => {
    const rack = await harness().rack()
    const { type, daw } = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
    const read = async () => {
      const drawn = await renderToString(h(MixerPane, { rack, view: daw, closeUp: 'close up: verse' }, () => 'both voices'))
      return drawn.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    }
    /** What daw.ts asks for a unit right now that isn't on the page. */
    const missing = (text: string, id: Daw, units: readonly Unit[]) =>
      units.flatMap((unit) =>
        (unit === 'eq' ? rack.desk.value.eq : [unit])
          .flatMap((_, band) => PANELS[id][unit](rack.desk.value, band).controls)
          .map(({ name, value, rough }) => `${name} ${rough ? '≈ ' : ''}${value}`)
          .filter((control) => !text.includes(control)),
      )

    expect(await read()).toContain('both voices')
    type('show in your DAW')
    expect(missing(await read(), 'reaper', rack.units)).toEqual([])
    type('daw Ableton Live')
    type('comp ratio 3')
    expect(await read()).toContain('Ratio 3.0 : 1')
    expect(missing(await read(), 'live', rack.units)).toEqual([])
    type('bypass comp')
    const without = await read()
    expect(without).not.toContain(PANELS.live.comp(rack.desk.value, 0).plugin)
    expect(missing(without, 'live', rack.units.filter((u) => u !== 'comp'))).toEqual([])
  })
})
