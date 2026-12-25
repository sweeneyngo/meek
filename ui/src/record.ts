/** The record of every command and what came of it, for the console. */
import { shallowRef } from 'vue'
import type { Command } from './line'

/** A command that was run or refused, and what came of it or what works instead. */
export type Entry = { text: string; came: string; isWrong: boolean }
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

export function createRecord() {
  /** The newest is the last. */
  const entries = shallowRef<readonly Entry[]>([])
  let last: Way = 'new'

  function add(text: string, answer: Answer, asked: Way = 'new') {
    const entry = entryOf(text, answer)
    const way = entry.isWrong ? 'new' : asked
    const isInstead = way === 'more' || (way === 'passing' && last === 'passing')
    last = way
    entries.value = [...(isInstead ? entries.value.slice(0, -1) : entries.value), entry].slice(-MOST)
    if (typeof answer === 'object' && typeof answer.done === 'object') void answer.done.then((done) => comes(entry, done))
  }
  /** By the time a match is done, others may stand under it. */
  function comes(entry: Entry, done: string | null) {
    if (done !== null) entries.value = entries.value.map((one) => (one === entry ? { ...one, came: cameIn(done) } : one))
  }
  return { entries, add }
}
