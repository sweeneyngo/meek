import { vi } from 'vitest'
import { fromSettings, toCore } from './chain'
import type { Desk } from './desk'
import { GOAL, harness, settle } from './fake-brain'
import { page } from './fake-page'
import { type Deferred, deferred, song } from './fixtures'
import type { Glide } from './glide'
import { isSame } from './rack'
import type { CoreBlock, Finished, Unit, Wanted } from './types'
import { createUndo } from './undo'

const GOES = toCore(fromSettings(GOAL))
/** What meek makes of what it is asked: its own knobs, or `other moves`, a reverb of the chorus's `own` or an `own echo` that only the chorus has, but for a block that is locked and what of the fader is yours. */
export const OWN = [{ part: 'Chorus', set: { send: -8 }, auto: ['send'] }]
export function answerTo({ chain, yours, mine }: Wanted, id: string): Finished {
  function found(b: CoreBlock): CoreBlock {
    if (id === 'own' && b.kind === 'verb') return { ...b, own: OWN }
    return id === 'own echo' && b.kind === 'echo' ? { ...b, set: { ...b.set, level: -40 }, own: [{ part: 'Chorus', set: { level: -9 }, auto: ['level'] }] } : b
  }
  const set = (b: CoreBlock) => (b.lock || !b.on ? b : found( ([...GOES.steps, ...GOES.sends].find((one) => one.id === b.id) ?? b)))
  const fader: CoreBlock = { id: 5, on: true, lock: false, kind: 'fader', set: { level: yours.level ?? 4, moves: yours.moves ?? (id === 'other moves' ? [[20, 24, -2]] : GOAL.moves) } }
  return { id, seconds: 72.9, file: `night-train take 2 ${id}.wav`, loud: 'as loud as the original', live: '', says: [{ text: 'that is a guess', line: 'verb' }], chain: { steps: chain.steps.map(set), sends: chain.sends.map(set), fader }, mine, saved: false }
}

/** A take, by the time it was checked. */
export const taken = (time: string, name = 'night-train') => ({ kind: 'song' as const, song: song(name, { finished: null, check: { time, input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } }) })

/** The page with a take on it, and a meek that answers when the test says so. */
export async function bench(glide?: Glide) {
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
export const file = (name: string) => JSON.stringify({ name })
export const LIVE = 'null'
