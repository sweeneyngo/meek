import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Component, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { type Daw, PANELS } from './daw'
import { installAudio } from './fake-audio'
import { harness, settle } from './fake-brain'
import { draw, drawable } from './fake-draw'
import { page } from './fake-page'
import MixerPane from './MixerPane.vue'
import paneText from './MixerPane.vue?raw'
import Mixer from './parts/Mixer.vue'
import mixerText from './parts/Mixer.vue?raw'
import Pane from './parts/Pane.vue'
import frameText from './parts/Pane.vue?raw'
import Words from './parts/Words.vue'
import wordsText from './parts/Words.vue?raw'
import { isSame } from './rack'
import type { Unit } from './types'
import { createUndo } from './undo'

/** There is no screen to measure here. A phone gets every plug-in at once, and a wide screen gets strips to press. */
const room = vi.hoisted(() => ({ w: 0 }))
vi.mock('./size', () => ({ useSize: () => ref({ w: room.w, h: 0 }) }))
/** What the browser keeps. The DAW stands where today's page puts it. */
const saved = new Map([['meek daw', 'live']])
beforeEach(() => {
  installAudio(60)
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) })
})
afterEach(() => void vi.unstubAllGlobals())
drawable([[MixerPane, paneText], [Mixer, mixerText], [Pane, frameText], [Words, wordsText]])

const pane: Component = MixerPane

describe('the mixer on the page', () => {
  it('has the numbers daw.ts gives for what is heard, in the DAW you pick, and opens what you press', async () => {
    const rack = await harness().rack()
    const { type, daw, line } = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
    const given = { rack, view: daw, closeUp: 'close up: verse' }
    const read = async () => {
      const drawn = await renderToString(h(pane, given, () => 'both voices'))
      return drawn.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    }
    /** What daw.ts asks for a unit right now. */
    const asked = (id: Daw, unit: Unit) =>
      (unit === 'eq' ? rack.desk.value.eq : [unit])
        .flatMap((_, band) => PANELS[id][unit](rack.desk.value, band).controls)
        .map(({ name, value, rough }) => `${name} ${rough ? '≈ ' : ''}${value}`)
    const missing = (text: string, id: Daw, units: readonly Unit[] = rack.units) => units.flatMap((unit) => asked(id, unit)).filter((control) => !text.includes(control))

    expect(await read()).toContain('both voices')
    type('show in your DAW')
    expect(missing(await read(), 'live')).toEqual([])
    type('daw REAPER')
    await nextTick()
    expect(saved.get('meek daw')).toBe('reaper')
    type('match')
    await settle()
    const matched = await read()
    expect(missing(matched, 'reaper')).toEqual([])
    for (const said of ['Low cut: safe up to 180 Hz', 'Volume moves', '0:10']) expect(matched).toContain(said)
    type('bypass fader')
    expect(await read()).not.toContain('Volume moves')
    type('comp ratio 3')
    expect(await read()).toContain('Ratio 3.0 : 1')

    room.w = 1200
    const { text, press } = draw(pane, { ...given, onAct: line.act })
    await press('ReaEQ')
    await press('ReaComp')
    expect(rack.open.value).toBe('comp')
    for (const control of asked('reaper', 'comp')) expect(text()).toContain(control)
    type('verb')
    await nextTick()
    for (const control of asked('reaper', 'room')) expect(text()).toContain(control)
    type('bypass verb')
    await nextTick()
    expect(text()).toContain('verb is off')
    // Nor any other plug-in's numbers in its place.
    expect(text()).not.toMatch(/ReaVerbate|Threshold|Frequency/)
  })
})
