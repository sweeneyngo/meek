/** What the form for a new song says: which files it needs, how each came out, and the one thing to press next. */
import type { Notes } from './parts/Lane.vue'
import { LOST } from './session'
import { LANES, type LaneName, type TrayState } from './tray'
import type { SongSummary } from './types'

/** What belongs in a lane, for somebody who has never heard the word over it. */
export const ASKS: Record<LaneName, { about: string; more: string; notes?: Notes }> = {
  original: { about: 'the song, with its singer', more: 'an mp3 is fine, also from a video' },
  'off-vocal': {
    about: 'the same song, without the singer',
    more: 'its instrumental or karaoke version, from the same release. sing over this one',
    notes: {
      title: 'where to get one',
      rows: [
        ['off vocal, instrumental', 'the last tracks of many singles, and many producers post theirs'],
        ['from a video', 'fine, if it is the official one'],
        ['a karaoke somebody else played', 'other music, however alike it sounds. meek can’t take it from the song'],
        ['none to be found', 'then this song has to wait: meek needs both'],
      ],
    },
  },
  you: {
    about: 'only your voice, no music',
    more: 'a phone recording is fine, and it can start anywhere',
    notes: {
      title: 'a good recording',
      rows: [
        ['headphones', 'so the microphone only gets you'],
        ['a quiet room', 'noise and echo stay in the song'],
        ['no effects', 'meek adds what the original has'],
      ],
    },
  },
}

/** What can be done with a voice that has the music in it. */
export const MIXED = 'is it your whole mix? meek can’t finish that, but says how it compares'

const FILES: Record<LaneName, string> = { original: 'original', 'off-vocal': 'off-vocal', you: 'voice' }

/** Something to press, and the command that is. */
export type Press = { text: string; does: readonly [verb: string, value?: string] }
/** Where you are: a large line, a small one, and what can be pressed. With `isLoss`, the small one is about something that will be gone. The first is the one to press next, and has your color. */
export type Step = { big: string; about?: string; isWrong?: boolean; isLoss?: boolean; next?: Press; others?: readonly Press[] }

const pick = (lane: LaneName, isAnother: boolean): Press => {
  const verb = lane === 'you' ? 'vocal' : lane
  if (isAnother) return { text: lane === 'you' ? 'pick your voice alone' : `pick another ${FILES[lane]}`, does: [verb] }
  return { text: lane === 'you' ? 'pick your voice' : `pick the ${FILES[lane]}`, does: [verb] }
}
const ALL: Press = { text: 'pick files', does: ['pick', 'files'] }

/** The hosted demo has nothing to take a file with. */
export const DEMO: Step = { big: 'this demo takes no files', about: 'meek mixes your cover on your own computer' }

type Given = { tray: TrayState; songs: readonly SongSummary[]; isMaking: boolean; isNarrow: boolean; isTouched: boolean; selected: string | null }

const HEARD: Record<string, string> = { original: 'the original', 'off-vocal': 'the off-vocal', you: 'you', singer: 'the original singer' }

/** meek is at work, and there is nothing to press. */
function working({ tray, isMaking }: Given): Step | null {
  if (isMaking) return { big: 'making your cover', about: 'it opens here by itself' }
  const busy = tray.busy.value
  if (busy?.kind !== 'hearing') return null
  return { big: `listening to ${busy.to === undefined ? busy.file : (HEARD[busy.to] ?? busy.file)}`, about: 'to find out what is in it' }
}

/** One file has to be another one. The others stay. */
function mending({ tray }: Given): Step | null {
  const { wrong, files, says, missing } = tray.now.value
  const others = files.length === 3 ? 'the other two stay' : 'what fits stays'
  if (wrong === 'swapped') return { big: 'these two look swapped', about: 'one press turns them round', next: { text: 'swap', does: ['swap'] } }
  if (wrong !== null) return { big: says, about: others, next: pick('off-vocal', true) }
  if (tray.isMixed.value) return { big: missing.length > 0 ? 'your voice has to be alone' : says, about: others, next: pick('you', true) }
  // The one that is missing is there, and can't be used.
  const bad = tray.lanes.value.find((lane) => lane.wrong !== undefined)
  return bad ? { big: says, about: others, next: pick(bad.name, true) } : null
}

/** Files are still to come. */
function waiting({ tray, isNarrow }: Given): Step | null {
  const { missing, files, says } = tray.now.value
  if (missing.length === 0) return null
  if (files.length === 0) return { big: `${isNarrow ? 'pick' : 'drop'} all three, in any order`, about: 'or one by one', next: ALL }
  const only = missing.length === 1 ? LANES.find((lane) => lane === missing[0]) : undefined
  if (only === undefined) return { ...counted(tray), next: ALL }
  return { big: says, next: pick(only, false), ...(only === 'you' && unsung(tray)) }
}
/** Without your voice there is still a song to keep, if it isn't there already. */
function unsung({ known }: TrayState): Pick<Step, 'about' | 'others'> {
  if (known.value !== null) return { about: `for one more take of ${known.value}` }
  return { about: 'or keep the song and sing another day', others: [{ text: 'sing later', does: ['sing', 'later'] }] }
}
/** How many are still to come, and which. A file that nobody can place yet is one of them. */
function counted({ now, strays }: TrayState): Pick<Step, 'big' | 'about'> {
  const { missing } = now.value
  const count = missing.length - strays.value.filter(({ wrong }) => wrong === null).length
  const names = missing.map((one) => HEARD[one] ?? one)
  const which = missing.length === LANES.length ? 'in any order' : names.join(count === missing.length ? ' and ' : ' or ')
  return { big: count === 1 ? 'one more file is missing' : 'two more files are missing', about: which.replace(/\byou$/, 'your voice') }
}

/** The next take of a song that is there, and what of the last one it takes the place of. */
function oneMore({ songs, isTouched, selected }: Given, known: string): Step {
  const isUnsaved = songs.find(({ name }) => name === known)?.finished?.saved === false
  const lost = [...(isUnsaved ? [LOST.song] : []), ...(isTouched && known === selected ? [LOST.blocks] : [])]
  return { big: `one more take of ${known}`, about: lost.join('. ') || 'the same two files, so it goes with that song', isLoss: lost.length > 0 }
}
/** All three are here. */
function ready(given: Given): Step {
  const { tray, songs } = given
  const { known: there, taken } = tray.now.value
  const next: Press = { text: 'finish', does: ['finish'] }
  const others: Press[] = songs.length > 0 ? [{ text: 'mix', does: ['mix'] }] : []
  if (tray.known.value !== null) return { ...oneMore(given, tray.known.value), next, others }
  if (there !== null) return { big: 'all three are here', about: `a song of its own, with the same two files as ${there}`, next, others }
  if (tray.isTaken.value) return { big: `you already have a song called ${taken}`, about: `so this one is ${tray.title.value}, or type another name`, next, others }
  return { big: 'all three are here', about: 'meek mixes you as the original singer was mixed', next, others }
}

/** What is wrong with no file in particular. Otherwise it stands in the lane of that file. */
function refusal({ tray, isMaking }: Given): string | undefined {
  const failed = tray.failed.value
  if (!failed || isMaking) return undefined
  return failed.n !== undefined && tray.lanes.value.some(({ file }) => file?.n === failed.n) ? undefined : failed.why
}

/** Only you know. If the answers aren't files, it says which one is meant. */
function asking({ tray }: Given): Step | null {
  const { ask, files } = tray.now.value
  if (!ask) return null
  const [one, ...more] = new Set(ask.choices.map(({ n }) => n))
  const about = more.length === 0 ? files.find(({ n }) => n === one)?.file : undefined
  return { big: ask.text, about: about ?? 'meek can’t tell that by the sound' }
}

export function stepOf(given: Given): Step {
  const now: Step = working(given) ?? asking(given) ?? mending(given) ?? waiting(given) ?? ready(given)
  const why = refusal(given)
  return why === undefined ? now : { ...now, about: why, isWrong: true }
}
