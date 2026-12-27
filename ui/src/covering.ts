/** The form for a new song on the last line: its files, and the one press from there to the finished cover or to the blocks. */
import { nextTick } from 'vue'
import type { Command } from './line'
import { until } from './making'
import type { Page } from './page'
import { VERBS, came, fileFor } from './tray'

type Answer = ReturnType<Command['run']>
/** What of the page this is about. */
export type Form = Pick<Page, 'adding' | 'opened'> & { finishing: Pick<Page['finishing'], 'finish'> }

/** Makes the song of the files in the form and waits for its blocks. Null if there are none to come. */
async function blocksOf({ adding, opened }: Form, anyway: boolean): Promise<string | null> {
  const name = await adding.make(anyway)
  if (name === null) return null
  await until(() => opened.value.kind !== 'opening')
  return opened.value.kind === 'ready' ? name : null
}

/** One press from the files to the finished song. The form stays until that is there. */
export function finishNew(page: Form, anyway: boolean): Answer {
  const { adding, finishing } = page
  const first = adding.tray.stands(anyway)
  if (first !== undefined) return first
  async function finish() {
    if ((await blocksOf(page, anyway)) === null) {
      const why = adding.tray.failed.value?.why
      adding.settle(null, why !== undefined)
      return why === undefined ? 'finish  dropped, you left it meanwhile. the song is in your list' : `finish  ${why}`
    }
    const said = await finishing.finish(anyway)?.done
    adding.settle(null)
    return said ?? null
  }
  return { done: finish(), meanwhile: 'finish  making your cover', isNews: true }
}

/** Without a finished song: the blocks, as they stand before anybody has turned them. */
export function mixNew(page: Form): Answer {
  async function mix() {
    const name = await blocksOf(page, false)
    page.adding.settle(null, page.adding.tray.failed.value !== null)
    return name === null ? null : `mix  ${name}`
  }
  return { done: mix(), meanwhile: 'mix  listening to your files', isNews: true }
}

/** Whether `mix` is about the files in the form. */
export const isReady = ({ adding }: Pick<Form, 'adding'>) => adding.isForm.value && adding.tray.stands() === undefined

/** What can be typed for the files of a new song. `vocal` and `swap` are for a song that is there too, and so are in adding.ts. */
export function coverCommands({ adding }: Pick<Form, 'adding'>): Command[] {
  const { demo, tray, isForm, open } = adding
  const needsForm = () => demo ?? (isForm.value ? undefined : 'only while you add a song. type new song')
  const isBusy = () => (tray.busy.value ? 'wait until meek has listened' : undefined)
  /** The files that are there already, to say of one what it is or to take it out again. */
  const choices = () => tray.now.value.files.map(({ file, says, wrong }) => ({ name: file, about: wrong ?? says ?? '' }))
  const lane = (verb: string, about: string): Command => ({ verb, takes: '<file>', alone: `pick ${about}`, about: 'one that is there already', choices, needs: () => needsForm() ?? isBusy(), run: (value) => fileFor(tray, verb, value) })
  const isOnlyYou = () => tray.now.value.ask === null && tray.now.value.missing.length === 1 && tray.now.value.missing[0] === 'you'

  return [
    {
      verb: 'pick',
      takes: 'files',
      about: 'all files of a new song at once, in any order',
      needs: () => demo ?? isBusy(),
      run(value) {
        if (value !== 'files') return 'files'
        if (!isForm.value) open('new', '')
        // The form has to be there first. The browser still counts this as part of the press.
        void nextTick(() => tray.picker.value())
        return undefined
      },
    },
    lane(VERBS.original, 'the song, with its singer'),
    lane(VERBS['off-vocal'], 'the same song, without the singer'),
    lane(VERBS.singer, 'the original singer alone, if you have that'),
    {
      verb: 'leave',
      takes: '<file>',
      about: 'take a file out of the new song again',
      choices,
      needs: () => needsForm() ?? isBusy(),
      run(value) {
        const file = tray.now.value.files.find((one) => one.file.toLowerCase() === value.toLowerCase())
        if (!file) return tray.now.value.files.map((one) => one.file).join(', ') || 'there is no file yet'
        return { done: came(tray, 'leave', tray.leave(file.n)) }
      },
    },
    {
      verb: 'sing',
      takes: 'later',
      about: 'keep the song without a vocal',
      needs: () => needsForm() ?? isBusy() ?? (isOnlyYou() ? undefined : 'pick the original and the off-vocal first'),
      run(value) {
        if (value !== 'later') return 'later'
        const done = adding.make().then((name) => {
          adding.settle('vocal', tray.failed.value !== null)
          return name === null ? null : `sing later  ${name} is in your songs`
        })
        return { done, meanwhile: 'sing later  listening to it', isNews: true }
      },
    },
    {
      verb: 'check',
      takes: 'my mix',
      about: 'hold your whole mix, with the music in it, against the original',
      needs: () => needsForm() ?? isBusy() ?? (tray.at('you') ? undefined : 'pick your mix first'),
      run: (value) => (value === 'my mix' ? { done: adding.checkNew().then(() => null) } : 'my mix'),
    },
  ]
}
