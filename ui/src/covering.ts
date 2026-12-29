/** The form for a new song on the last line: its files, and the one press from there to the finished cover or to the blocks. */
import { nextTick } from 'vue'
import type { Command } from './line'
import type { Form as Kept } from './left'
import { type Made, until } from './making'
import type { Page } from './page'
import { VERBS, came, fileFor } from './tray'

type Answer = ReturnType<Command['run']>
/** What of the page this is about. */
export type Form = Pick<Page, 'adding' | 'opened' | 'selected'> & { finishing: Pick<Page['finishing'], 'finish' | 'finishAway'> }

/** Whether the blocks of the new song are on the page. */
async function hasBlocks({ opened, selected }: Form, { song, isOpen }: Made): Promise<boolean> {
  if (!isOpen) return false
  await until(() => opened.value.kind !== 'opening' || selected.value !== song.name)
  return opened.value.kind === 'ready' && selected.value === song.name
}
/** The song is made, and its cover comes next, also for somebody who has left meanwhile: it takes the place of the one before. */
async function finishMade(page: Form, made: Made, anyway: boolean): Promise<string | null> {
  const isHere = await hasBlocks(page, made)
  const said = isHere ? await page.finishing.finish(anyway)?.done : await page.finishing.finishAway(made.song, anyway)
  page.adding.settle(null)
  return said ?? null
}
const whyNone = (verb: string, { adding }: Form) => `${verb}  ${adding.tray.failed.value?.why ?? 'not done'}`

/** One press from the files to the finished song. The form stays until that is there. */
export function finishNew(page: Form, anyway: boolean): Answer {
  const { adding } = page
  const first = adding.tray.stands(anyway)
  if (first !== undefined) return first
  const finish = async () => {
    const made = await adding.make({ anyway, isFinishing: true })
    return made ? finishMade(page, made, anyway) : whyNone('finish', page)
  }
  return { done: finish(), meanwhile: 'finish  making your cover', isNews: true }
}

/** Without a finished song: the blocks, as they stand before anybody has turned them. */
export function mixNew(page: Form): Answer {
  async function mix() {
    const made = await page.adding.make()
    if (!made) return whyNone('mix', page)
    await hasBlocks(page, made)
    page.adding.settle(null)
    return `mix  ${made.song.name}`
  }
  return { done: mix(), meanwhile: 'mix  listening to your files', isNews: true }
}

/** `mix` is about the files in the form as long as there are any, or no song. */
export const isForForm = ({ adding, songs }: Pick<Page, 'adding' | 'songs'>) => adding.isForm.value && (adding.tray.now.value.files.length > 0 || songs.value.length === 0)

/** After a reload, or the next day: the form is open again with its files, and a cover that was being made is made. */
export async function goOn(page: Form, was: Kept | null) {
  const { adding } = page
  if (was === null) return
  adding.open('new', '')
  if (was !== 'open') {
    const made = await adding.resume(was)
    if (made && was.isFinishing && made.song.check) return void (await finishMade(page, made, was.anyway))
    if (made) return adding.settle(null)
  }
  await adding.tray.look()
  if (adding.tray.now.value.files.length === 0) adding.goBack()
}

/** What can be typed for the files of a new song. `vocal` and `swap` are for a song that is there too, and so are in adding.ts. */
export const coverCommands = (page: Commanded): Command[] => [...fileCommands(page), ...songCommands(page)]
type Commanded = Pick<Page, 'adding' | 'view'> & { layouts: Pick<Page['layouts'], 'isNarrow'> }

const needing = ({ demo, tray, isForm }: Page['adding']) => ({
  needsForm: () => demo ?? (isForm.value ? undefined : 'only while you add a song. type new song'),
  isBusy: () => (tray.busy.value ? 'wait until meek has listened' : undefined),
})

/** Which files there are, and what each of them is. */
function fileCommands({ adding }: Commanded): Command[] {
  const { demo, tray, isForm, open } = adding
  const { needsForm, isBusy } = needing(adding)
  /** The files that are there already, to say of one what it is or to take it out again. */
  const choices = () => tray.now.value.files.map(({ file, says, wrong }) => ({ name: file, about: wrong ?? says ?? '' }))
  const lane = (verb: string, about: string): Command => ({ verb, takes: '<file>', alone: `pick ${about}`, about: 'one that is there already', choices, needs: () => needsForm() ?? isBusy(), run: (value) => fileFor(tray, verb, value) })

  return [
    {
      verb: 'pick',
      takes: 'files',
      about: 'all files of a new song at once, in any order',
      needs: () => demo ?? isBusy(),
      run(value) {
        if (value !== 'files') return 'files'
        const isNew = !isForm.value
        if (isNew) open('new', '')
        // The form has to be there first. The browser still counts this as part of the press.
        void nextTick(() => tray.picker.value(undefined, isNew))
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
      verb: 'start',
      takes: 'over',
      about: 'take all files out of the new song',
      needs: () => needsForm() ?? (tray.busy.value?.kind === 'making' ? 'meek is making your song' : undefined),
      run: (value) => (value === 'over' ? { done: came(tray, 'start over', tray.startOver()) } : 'over'),
    },
  ]
}

/** What becomes of them. */
function songCommands({ adding, view, layouts }: Commanded): Command[] {
  const { demo, tray, open } = adding
  const { needsForm, isBusy } = needing(adding)
  const isOnlyYou = () => tray.now.value.ask === null && tray.now.value.missing.length === 1 && tray.now.value.missing[0] === 'you'
  return [
    {
      verb: 'sing',
      takes: 'later',
      about: 'keep the song without a vocal',
      needs: () => needsForm() ?? isBusy() ?? (isOnlyYou() ? undefined : 'pick the original and the off-vocal first'),
      run(value) {
        if (value !== 'later') return 'later'
        const done = adding.make().then((made) => {
          if (!made) return `sing later  ${tray.failed.value?.why ?? 'not done'}`
          adding.settle('vocal')
          return `sing later  ${made.song.name} is in your songs`
        })
        return { done, meanwhile: 'sing later  listening to it', isNews: true }
      },
    },
    {
      verb: 'another',
      takes: 'take',
      about: 'sing the open song once more: the form with its files, which only waits for you',
      needs() {
        if (demo !== undefined || view.value.kind !== 'song') return demo ?? 'open a song first'
        return adding.doing.value ? 'meek is making your song' : isBusy()
      },
      run(value) {
        if (value !== 'take') return 'take'
        const { name } = view.value.kind === 'song' ? view.value.song : { name: '' }
        open('new', '')
        const done = tray.again(name).then(() => (tray.failed.value ? `another take  ${tray.failed.value.why}` : null))
        // Nothing can be dropped on a phone, so there the file is asked for at once.
        if (layouts.isNarrow.value) void nextTick(() => tray.picker.value('you'))
        return { done }
      },
    },
    {
      verb: 'name',
      takes: 'and parts',
      about: 'what the new song is called, and where its parts begin',
      needs: () => needsForm() ?? (tray.title.value === '' ? 'pick the original first' : undefined),
      run: (value) => (value === 'and parts' ? void (tray.isNamed.value = true) : 'and parts'),
    },
    {
      verb: 'check',
      takes: 'my mix',
      about: 'hold your whole mix, with the music in it, against the original',
      needs: () => needsForm() ?? isBusy() ?? (tray.at('you') ? undefined : 'pick your mix first'),
      run: (value) => (value === 'my mix' ? { done: adding.checkNew().then((why) => (why === undefined ? null : `check my mix  ${why}`)) } : 'my mix'),
    },
  ]
}
