/** The record of every command and what came of it, for the console. */
import { shallowRef } from 'vue'
import type { Command } from './line'

/** A command that was run or refused, and what came of it or what works instead. `times` is for one that was done over and over, as by a key that is held. */
export type Entry = { text: string; came: string; isWrong: boolean; times?: number }
/** How many it keeps. */
const MOST = 200

type Answer = ReturnType<Command['run']>
/** `undo  verb on` is the command and, after two spaces, what came of it. */
const cameIn = (done: string) => done.replace(/^.*?\s{2,}/, '')

function entryOf(text: string, answer: Answer): Entry {
  if (typeof answer === 'string') return { text, came: answer, isWrong: true }
  return { text, came: typeof answer?.done === 'string' ? cameIn(answer.done) : '', isWrong: false }
}

/** `more` is for a drag that goes on, and `passing` for a place on the way across the song. Both leave only the last. */
type Way = 'new' | 'more' | 'passing'
const verbOf = ({ text }: Entry) => text.split(' ', 1)[0]

export function createRecord() {
  /** The newest is the last. */
  const entries = shallowRef<readonly Entry[]>([])
  let last: Way = 'new'

  /** The entry that this one takes the place of. A key can be pressed during a drag, so a drag's own may not be the last. */
  function placeOf(entry: Entry, way: Way): number {
    if (way === 'more') return entries.value.findLastIndex((one) => !one.isWrong && verbOf(one) === verbOf(entry))
    return way === 'passing' && last === 'passing' ? entries.value.length - 1 : -1
  }
  function put(entry: Entry, at: number) {
    entries.value = (at < 0 ? [...entries.value, entry] : entries.value.with(at, entry)).slice(-MOST)
  }

  /** The last one, when this is only the same once more. */
  function sameAgain(text: string, answer: Answer): Entry | undefined {
    const before = entries.value.at(-1)
    return answer === undefined && before?.text === text && before.came === '' && !before.isWrong ? before : undefined
  }

  function add(text: string, answer: Answer, asked: Way = 'new') {
    const again = asked === 'new' ? sameAgain(text, answer) : undefined
    if (again) {
      put({ ...again, times: (again.times ?? 1) + 1 }, entries.value.length - 1)
      return
    }
    const entry = entryOf(text, answer)
    const way = entry.isWrong ? 'new' : asked
    put(entry, placeOf(entry, way))
    last = way
    void comes(entry, answer)
  }
  /** By the time a match is done, others may stand under it. */
  async function comes(entry: Entry, answer: Answer) {
    const done = typeof answer === 'object' && typeof answer.done === 'object' ? await answer.done : null
    if (done !== null) entries.value = entries.value.map((one) => (one === entry ? { ...one, came: cameIn(done) } : one))
  }
  return { entries, add }
}
