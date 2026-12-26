import { describe, expect, it } from 'vitest'
import { DAWS, PANELS, type Daw } from './daw'
import { fromSettings, untouched } from './chain'
import { BYPASS, UNITS, deskFor, deskOf, settingsFrom, uses, withUnit, without } from './desk'
import { KNOBS, KNOBS_OF, place, scaleOf, valueAt } from './knobs'
import { across, freqAt, response } from './pictures'
import type { Band, Settings, Unit } from './types'

const BELL: Band = { kind: 'bell', freq: 1000, gain: -4, bw: 1 }
const S: Settings = {
  eq: [BELL, { kind: 'high shelf', freq: 6000, gain: 3, bw: 1 }],
  comp: { threshold: -22, ratio: 3 },
  room: { decay: 1.6, send: -14, high_cut: 7000, low_cut: 180, width: 0.8 },
  delay: { ms: 375, level: -18, feedback: -6 },
  level: 2.5,
  moves: [[1, 2, 1.5]],
}

describe('settings', () => {
  it('survive being turned into knobs and back', () => {
    expect(settingsFrom(deskFor(S), S.moves)).toEqual(S)
    expect(settingsFrom(deskFor(BYPASS), S.moves)).toEqual(BYPASS)
  })

  it('do nothing until a knob is touched', () => {
    expect(settingsFrom(deskOf(untouched(fromSettings(S))), S.moves)).toEqual(BYPASS)
  })

  it('change one unit at a time', () => {
    const from = deskOf(untouched(fromSettings(S)))
    for (const unit of UNITS) {
      const s = settingsFrom(withUnit(from, unit, deskFor(S)), S.moves)
      expect(UNITS.filter((u) => uses(s, u))).toEqual([unit])
      expect(without(s, unit)).toEqual(BYPASS)
    }
  })
})

describe('knobs', () => {
  it('turn to the value they show, over their whole range', () => {
    for (const unit of UNITS) {
      for (const id of KNOBS_OF[unit]) {
        const scale = scaleOf(id, 0)
        expect(place(scale, scale.lo)).toBe(0)
        expect(place(scale, scale.hi)).toBe(1)
        for (const at of [0.2, 0.5, 0.9]) {
          expect(place(scale, valueAt(scale, at)), id).toBeCloseTo(at)
          expect(KNOBS[id].get(KNOBS[id].set(deskFor(S), valueAt(scale, at), 0), 0), id).toBeCloseTo(valueAt(scale, at))
        }
      }
    }
  })

  it('reach as far as a very quiet render needs', () => {
    expect(scaleOf('level', 4)).toEqual({ lo: -24, hi: 24 })
    expect(scaleOf('level', 31).hi).toBeGreaterThan(31)
    expect(scaleOf('threshold', -70).lo).toBeLessThan(-70)
  })
})

describe('other programs', () => {
  const shown = (daw: Daw, unit: Unit, s: Settings = S, band = 0) => Object.fromEntries(PANELS[daw][unit](deskFor(s), band).controls.map((c) => [c.name, c.value]))

  it('get the same settings in their own words', () => {
    expect(shown('reaper', 'eq')).toEqual({ Type: 'Band', Frequency: '1000 Hz', Gain: '−4.0 dB', Bandwidth: '1.0 oct' })
    expect(shown('reaper', 'eq', S, 1), 'a shelf as gentle as the others show it').toMatchObject({ Type: 'High shelf', Bandwidth: '1.9 oct' })
    expect(shown('live', 'eq')).toEqual({ Filter: 'Bell', Freq: '1 kHz', Gain: '−4.0 dB', Q: '1.41' })
    expect(shown('plugins', 'eq').Q, "FabFilter's Q of 1 is as wide as 0.71 elsewhere").toBe('2.0')
    expect(shown('plugins', 'eq', S, 1)).toMatchObject({ Shape: 'High Shelf', Frequency: '6 kHz', Gain: '+3.0 dB' })
    expect(shown('reaper', 'comp')).toMatchObject({ Threshold: '−22.0 dB', Ratio: '3.0 : 1' })
    expect(shown('reaper', 'delay')).toMatchObject({ Send: '−18.0 dB', 'Length (time)': '375 ms', Feedback: '−6.0 dB' })
    expect(shown('reaper', 'delay'), 'the length in notes that a new ReaDelay starts with would be added').toMatchObject({ 'Length (musical)': '0' })
    expect(shown('live', 'delay')).toMatchObject({ Feedback: '50%' })
    expect(shown('live', 'level')).toEqual({ Volume: '+2.5 dB' })
  })

  it('get a cut as steep as meek has it, with nothing that is only roughly the same', () => {
    const s: Settings = { ...S, eq: [{ kind: 'low cut', freq: 450, gain: 0, bw: 1 }, { kind: 'high cut', freq: 3170, gain: 0, bw: 1 }] }
    const both = (daw: Daw) => [0, 1].map((band) => shown(daw, 'eq', s, band))
    expect(both('reaper')).toEqual([
      { Type: 'High pass', Frequency: '450 Hz', Gain: '0.0 dB', Bandwidth: '1.9 oct' },
      { Type: 'Low pass', Frequency: '3170 Hz', Gain: '0.0 dB', Bandwidth: '1.9 oct' },
    ])
    expect(both('plugins')).toEqual([
      { Shape: 'Low Cut', Frequency: '450 Hz', Slope: '12 dB/oct', Q: '1.0' },
      { Shape: 'High Cut', Frequency: '3.2 kHz', Slope: '12 dB/oct', Q: '1.0' },
    ])
    expect(both('live')).toEqual([
      { Filter: '12 dB Low Cut', Freq: '450 Hz', Q: '0.71' },
      { Filter: '12 dB High Cut', Freq: '3.2 kHz', Q: '0.71' },
    ])
    expect(DAWS.flatMap(({ id }) => PANELS[id].eq(deskFor(s), 0).controls).filter((c) => c.rough)).toEqual([])
  })

  it('always say how to send to a reverb or delay, with none of the dry voice coming back', () => {
    for (const { id } of DAWS) {
      for (const unit of ['room', 'delay'] as const) {
        const all = shown(id, unit)
        expect(all.Send, `${id} ${unit}`).toMatch(/^−1\d\.0 dB$/)
        expect(all.Dry ?? all.Mix ?? all['Dry/Wet'], `${id} ${unit}`).toMatch(/^(−inf dB|100%)$/)
        expect(shown(id, unit, BYPASS).Send).toBe('−inf dB')
      }
    }
  })
})

describe('pictures', () => {
  it('draw an EQ as it sounds', () => {
    expect(response([BELL], 1000)).toBeCloseTo(-4)
    expect(response([BELL], 1000 * Math.SQRT2), 'half the gain, half the width away').toBeCloseTo(-2, 1)
    expect(response([BELL], 60)).toBeCloseTo(0, 1)
    const shelf = (kind: Band['kind']) => [50, 1000, 15000].map((f) => response([{ kind, freq: 1000, gain: 6, bw: 1 }], f))
    const [low, high] = [shelf('low shelf'), shelf('high shelf')]
    expect([low[0], low[1], low[2]].map((v) => Math.round(v ?? 0))).toEqual([6, 3, 0])
    expect([high[0], high[1], high[2]].map((v) => Math.round(v ?? 0))).toEqual([0, 3, 6])
    const cut = (kind: Band['kind']) => [250, 500, 1000, 2000, 4000].map((f) => Math.round(response([{ kind, freq: 1000, gain: 0, bw: 1 }], f)) + 0)
    expect(cut('high cut')).toEqual([0, 0, -3, -12, -24])
    expect(cut('low cut')).toEqual([-24, -12, -3, 0, 0])
  })

  it('put a frequency where a press there finds it again', () => {
    expect(freqAt(across(440, 700), 700)).toBeCloseTo(440)
  })
})
