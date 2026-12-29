/** What the commands of the page are given, and what they share. */
import type { Ref } from 'vue'
import type { Adding, AddingState, addingCommands } from './adding'
import type { Care } from './care'
import type { Takes } from './takes'
import type { DawPage } from './daw-page'
import type { Finishing } from './finishing'
import type { Layouts } from './layouts'
import { type Choice, type Command, listed } from './line'
import type { keptLook } from './parts/kept'
import type { Opened } from './racks'
import type { Review } from './review'
import type { createSession } from './session'
import type { Sound } from './sound'
import type { SongPart } from './timeline'

type Session = ReturnType<typeof createSession>

export type Page = Pick<Session, 'songs' | 'selected' | 'view'> & {
  /** What can be added, and whether a pane for that lies over the blocks. */
  adding: Parameters<typeof addingCommands>[0]['adding'] & Pick<AddingState, 'make' | 'resume' | 'doing' | 'checkNew' | 'goBack' | 'settle'> & { shown: Readonly<Ref<Adding | null>>; close: () => void }
  /** Renaming, deleting and the rest of looking after songs. */
  care: Care
  takes: Takes
  finishing: Finishing
  daw: DawPage
  layouts: Layouts
  review: Pick<Review, 'keep'>
  sound: Sound
  look: ReturnType<typeof keptLook>
  parts: Ref<readonly SongPart[]>
  /** The rack of the open song. */
  opened: Ref<Opened>
  /** Goes to another song. */
  goTo: (song: string) => void
}

export type FromList = Omit<Command, 'run' | 'alone'> & { choices: () => readonly Choice[] }

/** A command that only takes what is on its list. */
export const picks = (command: FromList, set: (name: string) => void): Command => ({
  ...command,
  run(name) {
    const names = command.choices().map((one) => one.name)
    if (!names.includes(name)) return listed(names)
    set(name)
  },
})
export const choices = (abouts: Record<string, string>) => Object.entries(abouts).map(([name, about]) => ({ name, about }))

/** What to do first while no song is open. When the list of songs never came, none was asked for either. */
export function first({ songs, selected, view }: Pick<Page, 'songs' | 'selected' | 'view'>): string {
  if (view.value.kind === 'loading') return 'wait for the song to load'
  if (songs.value.length > 0) return 'open another song, or add one with new song'
  return view.value.kind === 'failed' && selected.value === null ? 'reload this page' : 'add a song with new song'
}

/** The form for a new song has all of the screen, so nobody would see or hear what is turned behind it. */
export function inForm({ adding, songs }: Pick<Page, 'adding' | 'songs'>): string | undefined {
  if (!adding.isForm.value) return undefined
  return songs.value.length > 0 ? 'close the new song first' : (adding.tray.stands() ?? 'type finish first')
}

/** What to do first while there are no blocks. */
export function firstForBlocks(page: Page): string | undefined {
  const { view, opened } = page
  const form = inForm(page)
  if (form !== undefined) return form
  if (view.value.kind !== 'song') return first(page)
  if (opened.value.kind === 'ready') return undefined
  if (opened.value.kind === 'opening') return 'wait until meek has listened to your vocal'
  return `drop your vocal${view.value.song.check ? ' once more' : ''}, or type vocal`
}
