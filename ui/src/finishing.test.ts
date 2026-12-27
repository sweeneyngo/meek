import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Refused } from './api'
import { fromSettings, toCore } from './chain'
import type { Desk } from './desk'
import { installAudio } from './fake-audio'
import { GOAL, harness, settle } from './fake-brain'
import { page } from './fake-page'
import { type Deferred, deferred, song } from './fixtures'
import type { Glide } from './glide'
import { KNOBS } from './knobs'
import { isSame } from './rack'
import type { CoreBlock, Finished, Song, Unit, Wanted } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())
const GOES = toCore(fromSettings(GOAL))
/** What meek makes of what it is asked: its own knobs, or `other moves`, but for a block that is locked and what of the fader is yours. */
const OWN = [{ part: 'Chorus', set: { send: -8 }, auto: ['send'] }]
function answerTo({ chain, yours }: Wanted, id: string): Finished {
  const found = (b: CoreBlock) => (id === 'own' && b.kind === 'verb' ? { ...b, own: OWN } : b)
  const set = (b: CoreBlock) => (b.lock ? b : found(([...GOES.steps, ...GOES.sends].find((one) => one.id === b.id) ?? b)))
  const fader: CoreBlock = { id: 5, on: true, lock: false, kind: 'fader', set: { level: yours.level ?? 4, moves: yours.moves ?? (id === 'other moves' ? [[20, 24, -2]] : GOAL.moves) } }
  return { id, seconds: 72.9, file: `night-train take 2 ${id}.wav`, loud: 'as loud as the original', live: '', says: [{ text: 'that is a guess', line: 'verb' }], chain: { steps: chain.steps.map(set), sends: chain.sends.map(set), fader } }
}

/** A take, by the time it was checked. */
const taken = (time: string, name = 'night-train') => ({ kind: 'song' as const, song: song(name, { finished: null, check: { time, input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } }) })

/** The page with a take on it, and a meek that answers when the test says so. */
async function bench(glide?: Glide) {
  const rack = await harness().rack(glide)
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
  const { type, line, asked, answer, turn, you, rack, finishing, saved, went, fader, view } = await bench()
  turn('level', (d) => KNOBS.level.set(d, 6, 0))
  turn('room', (d) => KNOBS.send.set(d, -16, 0))
  expect([type('save'), type('finish'), type('finish')]).toEqual(['! save: type finish first', 'finish  making the song', 'finish  making the song'])
  expect(asked.map(({ take, yours, anyway }) => ({ take, yours, anyway })), 'a second press asks nothing').toEqual([{ take: 'v2', yours: { level: 6 }, anyway: false }])
  expect(type('rename day-train'), 'the page asks for the file by the name it has').toBe('! rename: wait until the song is made')
  const sent = asked[0]?.chain
  expect([...(sent?.steps ?? []), ...(sent?.sends ?? []), sent?.fader].map((b) => b?.lock), 'the fader goes by `yours`').toEqual([false, false, true, false, false])

  expect(await answer('finished')).toBe('finish  1:12, as loud as the original, 1 thing stays')
  expect([you(), went.value, finishing.word.value]).toEqual([file('finished'), ['finished'], 'save'])
  expect([fader(), rack.desk.value.room.send, rack.desk.value.riding, rack.desk.value.comp.threshold]).toEqual([6, -16, true, -24])
  expect([type('save'), saved.value]).toEqual(['save  night-train take 2 finished.wav', ['night-train take 2 finished.wav']])
  expect(finishing.apart.value.map(({ name, word }) => `${name} ${word}`), 'what you set is still off, and said').toEqual(['verb too dry', 'fader too loud'])

  turn('comp', (d) => KNOBS.ratio.set(d, 2, 0))
  expect([you(), finishing.word.value, type('save')]).toEqual([LIVE, 'finish', '! save: type finish first'])
  expect([type('undo').startsWith('undo  comp ratio'), you(), finishing.word.value], 'turned back, it is that song again').toEqual([true, file('finished'), 'save'])
  type('redo')
  type('finish')
  expect(await answer('finished 2')).toBe('finish  1:12, as loud as the original, 1 thing stays')
  expect([you(), went.value.length, rack.desk.value.comp.ratio], 'the pane opens by itself once').toEqual([file('finished 2'), 1, 2])
  expect(line.record.value.filter(({ text }) => text === 'finish').length).toBe(3)
  view.value = taken('v2', 'day-train')
  expect(type('save'), 'renamed since').toBe('save  day-train take 2 finished 2.wav')
})

it('an answer that is late changes nothing, and says why', async () => {
  const { type, answer, answers, turn, you, view, finishing, went, line, fader, meek } = await bench()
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

  // The file takes its time too, and a knob can turn meanwhile.
  const [{ finished }, blob] = [meek.api, deferred<Blob>()]
  meek.api.finished = () => blob.promise
  turn('comp', (d) => KNOBS.ratio.set(d, 5, 0))
  type('finish')
  await answer('fetched')
  turn('comp', (d) => KNOBS.ratio.set(d, 6, 0))
  blob.resolve(new Blob(['fetched']))
  await settle()
  expect([line.said.value.text, you(), finishing.fits.value]).toEqual(['finish  dropped, you changed something. finish again', LIVE, false])
  meek.api.finished = finished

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

  view.value = taken('v3')
  type('finish')
  expect(asked.at(-1)?.anyway, 'and not of the next one').toBe(false)

  const mix = taken('v4')
  view.value = { ...mix, song: { ...mix.song, check: { ...mix.song.check, time: 'v4', input: '', source: 'mix', lag_ms: 0, corr: 1 } } }
  expect(type('finish')).toBe('! finish: drop your vocal alone')
  view.value = { kind: 'song', song: song('night-train') }
  expect([finishing.first.value, finishing.isThere.value, type('finish')], 'an older meek').toEqual(['match', false, '! finish: this meek is too old for it. get the newest one'])
})

it('says so when you come back to a song whose blocks start again, and the demo makes none', async () => {
  const { type, view, line } = await bench()
  const goTo = async (to: ReturnType<typeof taken>) => {
    view.value = { kind: 'loading' }
    await settle()
    line.said.value = { text: 'song', isWrong: false }
    view.value = to
    await settle()
    return line.said.value.text
  }
  expect(await goTo(taken('v2')), 'nothing was set').toBe('song')
  type('comp ratio 2')
  expect([await goTo(taken('v1', 'kite')), await goTo(taken('v2'))]).toEqual(['song', 'song night-train  its blocks start again'])
  const made = taken('v2')
  expect(await goTo({ ...made, song: { ...made.song, finished: { id: '1' } } })).toBe('song night-train  its blocks start again. finish makes a new song')

  const rack = await harness().rack()
  const demo = page(made, ['demo'], 'demo', { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }), demo: 'only in your own meek' })
  expect([demo.finishing.first.value, demo.type('finish')]).toEqual(['match', '! finish: only in your own meek'])
})

it('knows what you have set: it stays, and with any of it a new take has to wait', async () => {
  const { type, asked, answer, you, rack, finishing } = await bench()
  const free = () => finishing.isFree.value
  expect([free(), type('bypass comp'), free()], 'a new take would have it on again').toEqual([true, 'bypass comp', false])
  type('finish')
  await answer('without comp')
  const ratio = rack.desk.value.comp.ratio
  type('comp ratio 2')
  type(`comp ratio ${ratio}`)
  expect([you(), finishing.word.value], 'nobody hears a knob of what is off').toEqual([file('without comp'), 'save'])
  type('undo')
  type('undo')
  type('bypass comp')
  type('fader moves off')
  expect(finishing.isFree.value).toBe(false)

  type('finish')
  expect(asked.at(-1)?.yours).toEqual({ moves: [] })
  await answer('no moves')
  expect(type('fader moves on')).toBe('fader  moves off → on')
  expect(rack.moves.value, 'the ones there were').toEqual(GOAL.moves)
})

it('what you keep stays, also what you never touched, and what a part has of its own goes out as it came', async () => {
  const { type, asked, answer, rack, finishing, turn } = await bench()
  turn('level', (d) => KNOBS.level.set(d, 3, 0))
  expect([type('keep comp'), type('keep fader'), finishing.isFree.value]).toEqual(['keep comp', 'keep fader', false])
  type('finish')
  const sent = () => asked.at(-1)
  expect([sent()?.chain.steps.map(({ lock }) => lock), sent()?.yours]).toEqual([[false, true], { level: 3, moves: [] }])
  const kept = [rack.desk.value.comp, rack.words.value.comp.word]
  await answer('own')
  expect([rack.desk.value.comp, rack.words.value.comp.word, rack.desk.value.level, rack.moves.value], 'as it was').toEqual([...kept, 3, []])

  turn('eq', (d) => KNOBS.gain.set(d, 1, 0))
  type('finish')
  expect(sent()?.chain.sends.map(({ own }) => own)).toEqual([OWN, undefined])
  expect(sent()?.chain.steps.map(({ lock }) => lock), 'it is still kept').toEqual([true, true])
  type('keep verb')
  await answer('own')
  expect(type('comp ratio 3').startsWith('comp  ratio'), 'and turned, it is only yours').toBe(true)
})

it('a part keeps what the song gave it until you turn that knob, and all of it is a step to undo', async () => {
  const { type, line, asked, answer, finishing } = await bench()
  type('match')
  await settle()
  type('finish')
  await answer('own')
  expect([type('undo'), finishing.word.value], 'nothing else has moved').toEqual(['undo  verb in the Chorus', 'finish'])
  expect([type('redo'), finishing.word.value]).toEqual(['redo  verb in the Chorus', 'save'])

  const sent = () => asked.at(-1)?.chain.sends.map(({ lock, own }) => [lock, own])
  expect(type('verb decay 2').endsWith('2.00 s')).toBe(true)
  type('finish')
  expect([sent(), finishing.evened.value]).toEqual([[[true, OWN], [false, undefined]], []])
  type('undo')
  expect([type('verb send -20').endsWith('-20.0 dB, in the Chorus too'), finishing.evened.value], line.said.value.text).toEqual([true, [{ name: 'verb', parts: 'the Chorus' }]])
  type('verb send -11')
  expect([finishing.word.value, finishing.evened.value], 'turned back, it is that song again').toEqual(['save', []])
  type('verb send -20')
  type('finish')
  expect(sent()).toEqual([[true, undefined], [false, undefined]])
  await answer('own')
  type('verb send -11')
  type('finish')
  expect(sent()?.[0], 'also after a song without it').toEqual([true, OWN])
  await answer('own')
  type('verb send -16')
  await settle()
  type('match verb')
  await settle()
  type('finish')
  expect(sent()?.[0], 'what a match has found is without it').toEqual([false, undefined])
})

it('has the take anew once meek has listened to it again, whatever came of the song', async () => {
  const { type, answer, answers, view, meek } = await bench()
  const old = (looked: boolean): Song => {
    const { song: one } = taken('v2')
    return { ...one, ...(one.check && { check: { ...one.check, looked } }) }
  }
  const [anew, at]: [Song[], { now: Song }] = [[], { now: old(false) }]
  meek.heardAgain = (one) => {
    anew.push(one)
    view.value = { kind: 'song', song: one }
  }
  meek.api.song = async () => at.now
  view.value = { kind: 'song', song: old(false) }
  type('finish')
  await answer('its file is gone')
  expect(anew, 'nobody listened').toEqual([])
  type('comp ratio 2')
  type('finish')
  at.now = old(true)
  answers.at(-1)?.reject(new Refused('music in your vocal', { says: [] }))
  await settle()
  expect(anew).toEqual([at.now])
  type('finish anyway')
  expect([await answer('finished'), anew.length], 'and it stays the same take').toEqual(['finish  1:12, as loud as the original, 1 thing stays', 1])
})

it('one undo takes the song back, also when you turned something and back again meanwhile', async () => {
  const { type, answer, rack } = await bench()
  type('fader level 6')
  type('finish')
  type('fader level 7')
  type('fader level 6')
  expect(await answer('finished')).toBe('finish  1:12, as loud as the original, 1 thing stays')
  const at = () => [rack.desk.value.level, rack.desk.value.comp.threshold]
  expect([at(), type('undo').startsWith('undo  '), at()]).toEqual([[6, -24], true, [6, 0]])

  type('redo')
  type('comp ratio 2')
  type('finish')
  expect([await answer('other moves'), type('undo')], 'where only the volume moves are others').toEqual(['finish  fader moved too. 1:12, as loud as the original, 1 thing stays', 'undo  fader moves'])
})

it('ends a match, unless it is refused, and a match that begins meanwhile turns the answer away', async () => {
  // Every block gets halfway and stays there.
  const { type, answer, rack, view, asked, finishing } = await bench((step) => {
    step(0.5)
    return () => undefined
  })
  const isMatching = () => rack.matching.value !== null
  const alone = view.value
  const mix = taken('v2')
  view.value = { ...mix, song: { ...mix.song, check: { time: 'v2', input: 'x.wav', source: 'mix', lag_ms: 0, corr: 1 } } }
  type('match')
  await settle()
  expect([type('finish'), type('finish loud'), isMatching()]).toEqual(['! finish: drop your vocal alone', '! finish: drop your vocal alone', true])
  view.value = alone
  expect([type('finish loud'), isMatching(), type('finish'), isMatching(), asked.length]).toEqual(['! finish: nothing or anyway comes after it', true, 'finish  making the song', false, 1])
  type('match')
  expect(finishing.isWorking.value, 'before a knob has turned').toBe(false)
  expect(await answer('late')).toBe('finish  dropped, you changed something. finish again')
})
