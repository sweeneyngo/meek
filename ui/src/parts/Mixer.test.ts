import { describe, expect, it, vi } from 'vitest'
import { type Component, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { DAWS, type Daw, PANELS } from '../daw'
import { type Desk, UNITS, deskFor } from '../desk'
import { draw, drawable } from '../fake-draw'
import type { Unit } from '../types'
import Mixer from './Mixer.vue'
import mixerText from './Mixer.vue?raw'
import Pane from './Pane.vue'
import paneText from './Pane.vue?raw'
import Words from './Words.vue'
import wordsText from './Words.vue?raw'

/** How wide the part finds itself. There is no screen here to measure. */
const room = vi.hoisted(() => ({ w: 0 }))
vi.mock('../size', () => ({ useSize: () => ref({ w: room.w, h: 0 }) }))
const PHONE = 375
const WIDE = 1200

const before = deskFor({
  eq: [
    { kind: 'low shelf', freq: 150, gain: -3.2, bw: 1 },
    { kind: 'bell', freq: 2400, gain: 2.1, bw: 0.7 },
  ],
  comp: { threshold: -21.5, ratio: 4.2 },
  room: { decay: 2.35, send: -13.4, high_cut: 6200, low_cut: 260, width: 0.6 },
  delay: { ms: 431, level: -17.6, feedback: -11 },
  level: -4.3,
  moves: [],
})
const turned: Desk = { ...before, comp: { threshold: -30, ratio: 2 }, room: { ...before.room, send: -8 }, level: 3 }

const mixer: Component = Mixer
/** The words of the mixer, as someone would read them. */
async function read(w: number, given: Record<string, unknown>) {
  room.w = w
  const drawn = await renderToString(h(mixer, given))
  return drawn.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ' ').replaceAll('&gt;', '>').replace(/\s+/g, ' ')
}
/** Every control daw.ts has for a unit, as the mixer writes it: its name, then its value. */
const asked = (daw: Daw, unit: Unit, desk: Desk) =>
  (unit === 'eq' ? desk.eq : [unit]).flatMap((_, band) => PANELS[daw][unit](desk, band).controls.map(({ name, value, rough }) => `${name} ${rough ? '≈ ' : ''}${value}`))

/** What daw.ts asks for that isn't there: on a phone's list, or beside the strips when that unit is open. */
async function missing(daw: Daw, unit: Unit, desk: Desk) {
  const list = await read(PHONE, { desk, modelValue: daw })
  const beside = await read(WIDE, { desk, modelValue: daw, open: unit })
  const { plugin } = PANELS[daw][unit](desk, 0)
  // The fader is no plug-in, and a list names it after its desk.
  const wanted = [...asked(daw, unit, desk), ...(unit === 'level' ? [] : [plugin])]
  return wanted.filter((text) => !list.includes(text) || !beside.includes(text))
}

drawable([[Mixer, mixerText], [Pane, paneText], [Words, wordsText]])

describe('the mixer', () => {
  it('opens what you press, in the DAW you pick, and goes to where a volume move starts', async () => {
    room.w = WIDE
    const listen = vi.fn()
    const { text, press } = draw(mixer, { desk: before, moves: [[75, 82.4, -1.5]], tips: { delay: ['Synced to the song: 1/4.'] }, onListen: listen })
    await press('ReaComp')
    for (const control of asked('reaper', 'comp', before)) expect(text()).toContain(control)
    await press('> delay')
    for (const control of [...asked('reaper', 'delay', before), 'Synced to the song: 1/4.']) expect(text()).toContain(control)
    await press('Ableton Live')
    for (const control of asked('live', 'delay', before)) expect(text()).toContain(control)
    expect(text()).not.toContain('ReaDelay')
    await press('1:15')
    expect(listen).toHaveBeenCalledExactlyOnceWith(75)
  })

  it.each(DAWS)('asks for every number the way $label does, and changes with the settings', async ({ id }) => {
    for (const desk of [before, turned]) {
      expect(await Promise.all(UNITS.map((unit) => missing(id, unit, desk)))).toEqual(UNITS.map(() => []))
      // The vocal track's own strip: what it sends, and its fader under that.
      const [reverb, delay, volume] = [PANELS[id].room, PANELS[id].delay, PANELS[id].level].map((panel) => panel(desk, 0).controls[0]?.value)
      expect(await read(WIDE, { desk, modelValue: id })).toContain(`> reverb ${reverb} > delay ${delay} ${volume}`)
    }
  })

  it('has no plug-in, track or send for what meek has no use for', async () => {
    const given = { desk: before, units: UNITS.filter((u) => u !== 'delay'), open: 'delay' }
    for (const w of [PHONE, WIDE]) expect(await read(w, given)).not.toMatch(/Delay track|> delay|ReaDelay/)
  })
})
