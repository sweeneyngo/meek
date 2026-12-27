import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BYPASS } from './desk'
import { installAudio } from './fake-audio'
import { type Change, harness, measured, settle } from './fake-brain'
import { page } from './fake-page'
import { report } from './fixtures'
import type { Glide } from './glide'
import { openOnPage } from './open-page'
import { chainOf } from './parts/stamps'
import { isSame } from './rack'
import { readings } from './readings'
import type { Settings } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

describe('the chain', () => {
  async function mix(glide?: Glide, change?: Change) {
    const { rack: open, sent } = harness(change)
    const rack = await open(glide)
    const here = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
    /** What the blocks say, once meek has listened again. */
    const says = async () => {
      await settle()
      return chainOf(rack).map(({ name, value, word }) => `${name} ${value} ${word}`)
    }
    /** And what is heard. */
    const all = async () => [await says(), sent.at(-1)]
    return { ...here, rack, says, all }
  }

  it('ends a match with nothing left to do although the tone still differs, and says what it leaves', async () => {
    const left = { from: 4000, to: null, db: -3 }
    const measure = (s: Settings) => {
      const r = measured(s)
      return { ...r, tone: { ...r.tone, fit: r.tone.fit && { ...r.tone.fit, left, says: s.eq.some(({ gain }) => gain === 5) ? 'Still 3 dB.' : 'meek’s EQ leaves 3 dB.' } } }
    }
    const { rack, line, type, says, review } = await mix(undefined, { measure })
    const editor = openOnPage({ rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) }, line, { time: () => 0, seek: () => undefined, isCovered: () => false })
    type('eq')
    type('layout review')
    await settle()
    expect([editor.leaves.value, review.left.value], 'a block with a card has it there').toEqual(['meek’s EQ leaves 3 dB.', []])
    type('match')
    expect((await says())[0]).toBe('eq 1 band set')
    expect(readings(rack.counted.value).filter(({ status }) => status === 'fix')).toEqual([])
    expect([editor.leaves.value, review.left.value, review.yours.value]).toEqual(['Still 3 dB.', [{ name: 'eq', text: 'Still 3 dB.' }], []])
    expect(type('match eq')).toBe('! match: eq is as far as meek goes, the rest may be your voice')
    type('bypass eq')
    await settle()
    expect(editor.leaves.value, 'without its EQ there is nothing to say of one').toBeUndefined()
  })

  it('goes back and on again through every change to the sound, and to what each block said', async () => {
    const { type, line, rack, says, all } = await mix()
    const first = await all()
    expect(first[0]).toEqual(['eq 0 bands dull', 'comp 4.0:1 uneven', 'verb 1.40 s dry', 'echo 400 ms missing', 'fader 0.0 dB too quiet'])
    const steps = [
      () => expect(type('eq 1 6k +5')).toBe('eq  1 high shelf 5.00 kHz 0.0 dB → high shelf 6.00 kHz +5.0 dB'),
      () => expect(type('COMP Threshold −24')).toBe('comp  threshold 0.0 dB → -24.0 dB'),
      () => {
        for (const [i, ratio] of ['3.5', '3.2', '3'].entries()) line.act('comp', `ratio ${ratio}`, i > 0)
        expect(line.said.value.text, 'a drag is one step').toBe('comp  ratio 4.0:1 → 3.0:1')
      },
      () => expect(type('bypass verb')).toBe('bypass verb'),
      () => void rack.fix('level'),
    ]
    const seen = [first]
    for (const step of steps) {
      if (step === steps.at(-1)) line.act('fader')
      step()
      seen.push(await all())
      for (const nothing of ['hear original', 'comp', 'comp ratio 99', 'comp ratio 3 4', 'echo time 400']) type(nothing)
    }
    expect(seen.at(-1)?.[0]).toEqual(['eq 1 band match', 'comp 3.0:1 match', 'verb 1.40 s off', 'echo 400 ms missing', 'fader +4.0 dB match'])
    for (const before of seen.slice(0, -1).toReversed()) {
      type('undo  what came of it')
      expect(await all()).toEqual(before)
    }
    expect(type('undo')).toBe('! undo: nothing was changed yet')
    for (const after of seen.slice(1)) {
      type('redo')
      expect(await all()).toEqual(after)
    }
    expect([type('undo'), type('undo')]).toEqual(['undo  fader level +4.0 dB → 0.0 dB, fader moves on → off', 'undo  verb on'])
    type('comp  ratio 3.0:1 → 2.0:1')
    expect((await says())[1], 'an answer can be typed too').toBe('comp 2.0:1 match')
    expect(type('redo')).toBe('! redo: nothing was undone just now')
    const turned = await all()
    expect(type('reset')).toBe('reset  eq 1 high shelf 6.00 kHz +5.0 dB → high shelf 5.00 kHz 0.0 dB, comp threshold -24.0 dB → 0.0 dB, comp ratio 2.0:1 → 4.0:1')
    expect(await all()).toEqual(first)
    expect(type('reset')).toBe('! reset: nothing was changed yet')
    type('undo')
    expect(await all(), 'a reset is one step').toEqual(turned)
    type('reset')
    type('comp ratio 3')
    type('comp ratio 4')
    expect(type('reset'), 'where every knob reads as it did, there is nothing to list').toBe('reset')
  })

  it('says what to change in your project when nothing here can help', async () => {
    const wet = (s: Settings) => report({ tail_early: 8, level: s.level - 4 })
    const { type, line, rack, review } = await mix(undefined, { goal: { ...BYPASS, level: 4 }, measure: wet })
    const asks = 'Turn the reverb in your project down about 8 dB, then drop a new render.'
    expect(type('match verb')).toBe(`! match: ${asks}`)
    expect(review.yours.value).toEqual([{ name: 'verb', text: asks }])
    const undo = createUndo({ now: rack.now, go: rack.go, isSame })
    const { forYou } = openOnPage({ rack, undo }, line, { time: () => 0, seek: () => undefined, isCovered: () => false })
    expect(forYou.value, 'the open fader can still be set here').toBeUndefined()
    type('verb')
    expect(forYou.value).toBe(asks)
  })

  it('sets one block after another until you stop it, and undo brings everything back', async () => {
    /** The reverb gets too wet, and nobody can tell what the echo does. */
    const stubborn = (s: Settings) => {
      const r = measured(s)
      const wet = { diff: 9, yours: 9, status: 'fix' as const }
      return { ...r, delay: { ...r.delay, status: 'unknown' as const }, space: r.space.map((x) => (x.key === 'tail_early' && s.room ? { ...x, ...wet } : x)) }
    }
    const turns: ((at: number) => void)[] = []
    const { type, line, rack, all, sound } = await mix((step) => {
      turns.push(step)
      return () => undefined
    }, { measure: stubborn })
    /** Lets every knob turn to its end. */
    const run = async () => {
      while (rack.matching.value) {
        await settle()
        turns.shift()?.(1)
      }
      await settle()
    }
    const press = () => line.keys.value.find(({ key }) => key === 'm')?.press()
    const first = await all()
    type('match')
    await settle()
    turns.shift()?.(1)
    await settle()
    turns.shift()?.(0.5)
    expect(type('verb'), 'you can look at another block meanwhile').toBe('verb')
    await settle()
    expect([line.keys.value[0]?.text, turns.length, rack.matching.value !== null]).toEqual(['play', 0, true])
    press()
    expect(rack.matching.value).toBeNull()
    expect(line.said.value.text).toBe('match  stopped, set eq 1 high shelf 5.00 kHz 0.0 dB → high shelf 5.00 kHz +5.0 dB, comp threshold 0.0 dB → -12.0 dB')
    const stopped = await all()
    expect([stopped[0], turns.length, sound.playing.value], 'and nothing goes on').toEqual([['eq 1 band match', 'comp 4.0:1 match', 'verb 1.40 s dry', 'echo 400 ms by ear', 'fader 0.0 dB too quiet'], 0, false])
    type('undo')
    expect(await all()).toEqual(first)
    type('redo')
    expect(await all()).toEqual(stopped)

    type('bypass echo')
    press()
    await settle()
    expect(type('music off'), 'you can listen meanwhile').toBe('music off')
    await run()
    expect(line.said.value.text).toBe('match  set verb send off → -11.0 dB, fader level 0.0 dB → +4.0 dB, fader moves off → on, verb is still too wet')
    expect((await all())[0]).toEqual(['eq 1 band match', 'comp 4.0:1 match', 'verb 1.40 s too wet', 'echo 400 ms off', 'fader +4.0 dB match'])
    expect(type('match echo')).toBe('! match: echo is off, so switch it on first')
    for (let i = 0; i < 3; i++) type('undo')
    expect(await all(), 'each match was one step').toEqual(first)

    press()
    for (const back of ['undo', 'reset']) {
      if (!rack.matching.value) press()
      expect([type(back), rack.matching.value, await all()], 'before a knob moves, there is only a match to stop').toEqual([`${back}  match stopped`, null, first])
    }
    press()
    await run()
    expect(line.said.value.text, 'all of it once more').toMatch(/^match  set eq 1 .*, comp threshold 0\.0 dB → -24\.0 dB, verb send .*, verb is still too wet, set echo by ear$/)
    type('undo')
    for (const hand of ['comp ratio 3', 'bypass verb']) {
      press()
      await settle()
      expect([type(hand).startsWith('!'), rack.matching.value], hand).toEqual([false, null])
    }
    const before = turns.length
    press()
    type('comp ratio 2')
    await settle()
    expect([turns.length, rack.matching.value], 'a hand that is quicker leaves nothing to begin').toEqual([before, null])
    press()
    await settle()
    const refused = type('hear them')
    await run()
    expect([line.said.value.isWrong, line.said.value.text], 'a refusal stays to be read').toEqual([true, refused.slice(2)])
    type('undo')
    await settle()
    type('match eq')
    await settle()
    rack.close()
    await settle()
    expect(line.said.value.text, 'on another song it has nothing to tell').toBe('match eq')
  })

  it('opens the block that is asked for, and says what works', async () => {
    const { type, line, rack } = await mix()
    const press = (key: string) => {
      line.keys.value.find((one) => one.key === key)?.press()
      return [line.said.value.text, rack.open.value]
    }
    expect([press('['), press(']'), press(']')], 'round and round').toEqual([['fader', 'level'], ['eq', 'eq'], ['comp', 'comp']])
    expect([type('verb'), rack.open.value]).toEqual(['verb', 'room'])
    expect(press('b')).toEqual(['bypass verb', 'room'])
    expect(['comp ratio 99', 'echo feedback -5', 'comp knee 3', 'eq 1 loud', 'bypass gate'].map(type)).toEqual([
      '! comp: ratio 1.0:1 to 12.0:1',
      '! echo: feedback 3 % to 89 %',
      '! comp: threshold, ratio',
      expect.stringMatching(/^! eq: 1 such as 3\.2k \+2/),
      '! bypass: eq, comp, verb, echo, fader',
    ])
    const cut = ['eq 1 400 +5 q1', 'eq 1 low-cut 90', 'eq 1 low cut 90 +3', 'eq 1 bell'].map(type)
    expect(cut, 'a cut has no gain, and leaves none behind').toEqual([
      'eq  1 high shelf 5.00 kHz 0.0 dB → 400 Hz +5.0 dB q1.00',
      'eq  1 400 Hz +5.0 dB q1.00 → low cut 90 Hz',
      '! eq: 1 such as 3.2k +2 q1.1 or low cut 80, from 79 Hz to 18.0 kHz and -15.0 dB to +15.0 dB. Only a bell has a q, and a cut has no gain',
      'eq  1 low cut 90 Hz → 90 Hz 0.0 dB q1.41',
    ])
    const rows = (text: string) => {
      line.open(text)
      return line.hints.value.map((hint) => hint.text)
    }
    expect([rows('comp'), rows('comp r'), rows('comp ratio 3')]).toEqual([['comp', 'comp <setting>'], ['comp ratio <ratio>', 'comp threshold <dB>'], ['comp ratio <ratio>']])
  })
})
