import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Refused } from './api'
import { fromSettings, toCore } from './chain'
import type { Desk } from './desk'
import { installAudio } from './fake-audio'
import { GOAL, harness, settle } from './fake-brain'
import { page } from './fake-page'
import { type Deferred, deferred, song } from './fixtures'
import { KNOBS } from './knobs'
import { isSame } from './rack'
import type { CoreBlock, Finished, Unit, Wanted } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

const GOES = toCore(fromSettings(GOAL))
/** What meek makes of what it is asked: its own knobs, but for a block that is locked and what of the fader is yours. */
function answerTo({ chain, yours }: Wanted, id: string): Finished {
  const set = (b: CoreBlock) => (b.lock ? b : ([...GOES.steps, ...GOES.sends].find((one) => one.id === b.id) ?? b))
  const fader: CoreBlock = { id: 5, on: true, lock: false, kind: 'fader', set: { level: yours.level ?? 4, moves: yours.moves ?? GOAL.moves } }
  return { id, seconds: 72, file: `night-train take 2 ${id}.wav`, loud: 'as loud as the original', live: '', says: [{ text: 'that is a guess', line: 'verb' }], chain: { steps: chain.steps.map(set), sends: chain.sends.map(set), fader } }
}

/** A take, by the time it was checked. */
const taken = (time: string, name = 'night-train') => ({ kind: 'song' as const, song: song(name, { finished: null, check: { time, input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } }) })

/** The page with a take on it, and a meek that answers when the test says so. */
async function bench() {
  const rack = await harness().rack()
  const undo = createUndo({ now: rack.now, go: rack.go, isSame })
  const here = page(taken('v2'), ['night-train', 'kite'], 'night-train', { kind: 'ready', rack, undo })
  const [asked, answers, heard]: [Wanted[], Deferred<Finished>[], string[]] = [[], [], []]
  here.meek.api.finish = (_, wanted) => {
    asked.push(wanted)
    const next = deferred<Finished>()
    answers.push(next)
    return next.promise
  }
  // A file with `big` in it is more than there is room for.
  here.meek.api.finished = async (_, id) => new Blob([id])
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData(bytes: ArrayBuffer) {
      const name = new TextDecoder().decode(bytes)
      if (name === 'big') throw new RangeError('no room')
      return { name }
    }
  })
  vi.spyOn(here.sound, 'finished').mockImplementation((file) => void heard.push(JSON.stringify(file)))
  async function answer(id: string, at = answers.length - 1) {
    const wanted = asked[at]
    if (wanted) answers[at]?.resolve(answerTo(wanted, id))
    await settle()
    await settle()
    return here.line.said.value.text
  }
  const turn = (unit: Unit, change: (d: Desk) => Desk) => {
    undo.begin()
    rack.turn(change(rack.desk.value), unit)
  }
  return { ...here, rack, asked, answers, answer, turn, /** What `you` is now. */ you: () => heard.at(-1), fader: () => rack.desk.value.level }
}
const file = (name: string) => JSON.stringify({ name })
const LIVE = 'null'

it('`you` is the file until a knob turns, `save` hands out that one, and what you set stays', async () => {
  const { type, line, asked, answer, turn, you, rack, finishing, saved, went, fader } = await bench()
  turn('level', (d) => KNOBS.level.set(d, 6, 0))
  turn('room', (d) => KNOBS.send.set(d, -16, 0))
  expect([type('save'), type('finish'), type('finish')]).toEqual(['! save: type finish first', 'finish  making the song', 'finish  making the song'])
  expect(asked.map(({ take, yours, anyway }) => ({ take, yours, anyway })), 'a second press asks nothing').toEqual([{ take: 'v2', yours: { level: 6 }, anyway: false }])
  const sent = asked[0]?.chain
  expect([...(sent?.steps ?? []), ...(sent?.sends ?? []), sent?.fader].map((b) => b?.lock), 'the fader goes by `yours`').toEqual([false, false, true, false, false])

  expect(await answer('finished')).toBe('finish  1:12, as loud as the original, 1 thing stays')
  expect([you(), went.value, finishing.word.value]).toEqual([file('finished'), ['finished'], 'save'])
  expect([fader(), rack.desk.value.room.send, rack.desk.value.riding, rack.desk.value.comp.threshold]).toEqual([6, -16, true, -24])
  expect([type('save'), saved.value]).toEqual(['save  night-train take 2 finished.wav', ['night-train take 2 finished.wav']])

  turn('comp', (d) => KNOBS.ratio.set(d, 2, 0))
  expect([you(), finishing.word.value, type('save')]).toEqual([LIVE, 'finish', '! save: type finish first'])
  expect([type('undo').startsWith('undo  comp ratio'), you(), finishing.word.value], 'turned back, it is that song again').toEqual([true, file('finished'), 'save'])
  type('redo')
  type('finish')
  expect(await answer('finished 2')).toBe('finish  1:12, as loud as the original, 1 thing stays. type finished')
  expect([you(), went.value.length, rack.desk.value.comp.ratio], 'the pane opens by itself once').toEqual([file('finished 2'), 1, 2])
  expect(line.record.value.filter(({ text }) => text === 'finish').length).toBe(3)
})

it('an answer that is late changes nothing, and says why', async () => {
  const { type, answer, answers, turn, you, view, finishing, went, line, fader } = await bench()
  type('finish')
  turn('comp', (d) => KNOBS.ratio.set(d, 2, 0))
  expect([finishing.isWorking.value, finishing.word.value], 'it can be pressed again at once').toEqual([false, 'finish'])
  expect(await answer('late')).toBe('finish  dropped, you changed something. finish again')
  expect([you(), fader(), went.value]).toEqual([undefined, 0, []])

  // The first of two answers is for nobody, whichever comes first.
  type('finish')
  turn('comp', (d) => KNOBS.ratio.set(d, 3, 0))
  type('finish')
  expect(await answer('old', 1)).toBe('finish  making the song')
  expect([await answer('new', 2), you()]).toEqual(['finish  1:12, as loud as the original, 1 thing stays', file('new')])

  turn('comp', (d) => KNOBS.ratio.set(d, 2, 0))
  type('finish')
  view.value = taken('v3')
  expect([you(), finishing.made.value, await answer('of take 2')]).toEqual([LIVE, null, 'finish  dropped, a newer vocal came in. finish again'])
  type('finish')
  view.value = taken('v1', 'kite')
  answers.at(-1)?.reject(new Error('no such take'))
  await settle()
  expect([line.said.value.text, finishing.wrong.value]).toEqual(['finish  dropped, you left night-train meanwhile', ''])
})

it('says why there is no song, and what is left where it can’t be played', async () => {
  const { type, answer, answers, asked, finishing, view, you, line, went, turn } = await bench()
  type('finish')
  answers[0]?.reject(new Refused('music in your vocal', { says: [{ text: 'render it alone', line: 'vocal' }] }))
  await settle()
  expect([line.said.value.text, finishing.title.value, went.value]).toEqual(['finish  music in your vocal', 'not finished', ['finished']])
  type('finish anyway')
  await answer('big')
  // There was no room to play it, and it can be saved all the same.
  expect([finishing.title.value, went.value.length, you(), type('save')]).toEqual(['finished', 2, undefined, 'save  night-train take 2 big.wav'])
  turn('comp', (d) => KNOBS.ratio.set(d, 2, 0))
  type('finish')
  expect(asked.map(({ anyway }) => anyway), 'you have said so of this take').toEqual([false, true, true])
  answers.at(-1)?.reject(new Error("meek doesn't answer. Is it still running?"))
  await settle()
  expect([line.said.value.text, finishing.wrong.value, finishing.isWorking.value]).toEqual(['finish: not done', "meek doesn't answer. Is it still running?", false])
  type('play')
  expect(finishing.wrong.value).toBe('')

  const mix = taken('v4')
  view.value = { ...mix, song: { ...mix.song, check: { ...mix.song.check, time: 'v4', input: '', source: 'mix', lag_ms: 0, corr: 1 } } }
  expect(type('finish')).toBe('! finish: drop your vocal alone')
  view.value = { kind: 'song', song: song('night-train') }
  expect([finishing.first.value, finishing.isThere.value, type('finish')], 'an older meek').toEqual(['match', false, '! finish: this meek is too old for it. get the newest one'])
})
