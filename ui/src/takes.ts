/** The checks there have been of one song: how much each was off, by how much, and whether that is closer than the one before. To look at only, so your last check stays what your blocks are set by. */
import { type Ref, computed, ref, shallowRef } from 'vue'
import { type Command, OFF, listed, plain } from './line'
import { type Page, first } from './page'
import { type Reading, readings } from './readings'
import type { Song, Take } from './types'

/** One reading that was off in this check or in the one before. */
export type Off = { label: string; now: string; was: string }
/** `no` is the number of the song it became. `name` is that number, or for any other when it was checked, and `before` is the same of the check before. */
export type Looked = { n: number; no: number | undefined; name: string; time: string; off: number; since: string; rows: Off[]; before: string | null }

/** How far off one reading is, in few words. */
function far({ status, apart, sticks, yours, theirs, unit, isLeft }: Reading): string {
  if (status === 'unknown') return 'by ear'
  if (isLeft) return 'left as it is'
  if (status === 'ok') return 'close enough'
  if (sticks !== undefined) return `${sticks} sticks out`
  if (apart !== undefined) return apart
  const of = (v: string) => (v === 'none' ? v : `${v} ${unit}`)
  return theirs === '' ? `${of(yours)} apart` : `${of(yours)}, original ${of(theirs)}`
}

const offIn = (all: readonly Reading[]) => all.filter(({ status }) => status === 'fix').length

/** The plain difference of the two numbers at the end of the rows, so that it always adds up. A reading that was off and that meek can't tell now may only look closer, so that is said. */
function since(now: readonly Reading[], before: readonly Reading[], no: number | undefined): string {
  const more = offIn(now) - offIn(before)
  const last = no === undefined ? 'before' : `take ${no}`
  const said = more === 0 ? `as many as ${last}` : `${Math.abs(more)} ${more < 0 ? 'fewer' : 'more'} than ${last}`
  const unsure = now.filter((one, i) => one.status === 'unknown' && before[i]?.status === 'fix').length
  return unsure > 0 ? `${said}, ${unsure} by ear` : said
}

/** What is off now, and what was off the check before. */
const rowsOf = (now: readonly Reading[], before: readonly Reading[] | null): Off[] =>
  now.flatMap((one, i) => {
    const old = before?.[i]
    if (one.status !== 'fix' && old?.status !== 'fix') return []
    // The delay shows whichever of its three numbers is off, so the one before may be another.
    const named = old && old.label !== one.label ? `${old.label} ` : ''
    return [{ label: one.label, now: far(one), was: old ? `${named}${far(old)}` : '' }]
  })

/** `14:02` for one from today and `25 dec 14:02` for an older one, by your own clock. */
export function when(time: string): string {
  const at = new Date(time)
  const [day, clock] = [at.toLocaleString('en-GB', { day: 'numeric', month: 'short' }).toLowerCase(), at.toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit' })]
  return at.toDateString() === new Date().toDateString() ? clock : `${day} ${clock}`
}

/** What each check is called. Only one that became a song has a number, the one in the name of its file: whoever was refused twice has sung no third take. An older meek numbers all of them. */
function called(takes: readonly Take[], numbered: readonly string[] | undefined) {
  const names = new Set<string>()
  return takes.map(({ n, time }) => {
    const at = numbered?.indexOf(time) ?? n - 1
    const no = at < 0 ? undefined : at + 1
    const short = no === undefined ? when(time) : String(no)
    let name = short
    for (let more = 2; names.has(name); more++) name = `${short} (${more})`
    names.add(name)
    return { no, name }
  })
}

function looked(takes: readonly Take[], numbered: readonly string[] | undefined): Looked[] {
  const names = called(takes, numbered)
  const all = takes.map(({ n, time, report }, i) => ({ n, time, no: names[i]?.no, name: names[i]?.name ?? '', read: readings(report) }))
  return all.map(({ read, ...one }, i) => {
    const last = all[i - 1]
    const about = { ...one, off: offIn(read), rows: rowsOf(read, last?.read ?? null), before: last?.name ?? null }
    if (last) return { ...about, since: since(read, last.read, last.no) }
    // The oldest one there is need not be the first: only the last twelve come, and one may not be readable.
    return { ...about, since: one.n === 1 ? 'the first' : '' }
  })
}

/** How one check did, in a line. */
const summed = ({ off, since: change }: Looked) => [`${off} off`, change].filter(Boolean).join(', ')

/** The demo has its one check and no list of them. */
const takesOf = ({ takes, check, report }: Song): readonly Take[] => takes ?? (check && report ? [{ n: 1, time: check.time, report }] : [])

export function createTakes(song: Readonly<Ref<Song | null>>) {
  /** Which one is open, of the song as it was then. A new check or other parts close it. */
  const picked = shallowRef<{ of: Song; n: number } | null>(null)
  /** Counts the times one was opened, for the page to bring it into view. */
  const looks = ref(0)
  /** Oldest first. */
  const list = computed(() => (song.value ? looked(takesOf(song.value), song.value.numbered) : []))
  const shown = computed(() => list.value.find(({ n }) => picked.value?.of === song.value && picked.value.n === n))
  function look(n: number) {
    if (!song.value) return
    picked.value = { of: song.value, n }
    looks.value += 1
  }
  const close = () => void (picked.value = null)
  return { list, shown, looks, look, close }
}
export type Takes = ReturnType<typeof createTakes>

export function takeCommands(page: Page): Command[] {
  const { takes, layouts, adding, opened, view } = page
  function choices() {
    const all = takes.list.value.map((one) => ({ name: one.name, about: summed(one) }))
    return all.length > 0 ? [{ name: OFF, about: 'close the one that is open' }, ...all] : []
  }
  function needs() {
    if (view.value.kind !== 'song') return first(page)
    return takes.list.value.length > 0 ? undefined : 'a check first: drop your vocal'
  }
  return [
    {
      verb: 'take',
      takes: '<n>',
      about: 'what was off in an earlier check, by its number or its time, or: take off',
      needs,
      // Only the last ones are there, and `take 1` is none of them once they start at 4. It is not take 10 either.
      whole: true,
      choices,
      now: () => takes.shown.value?.name ?? OFF,
      run(value) {
        // A line that a press left has what came of it after two spaces.
        const name = plain(value.split(/\s{2,}/, 1)[0] ?? '')
        if (name === OFF) return takes.close()
        const found = takes.list.value.find((one) => one.name === name)
        if (!found) return `there is take ${listed(takes.list.value.map((one) => one.name))}`
        takes.look(found.n)
        // Your vocal has them under it, so that stays as it is. Opened again, it would take the focus off the row you pressed.
        if (adding.shown.value !== 'vocal') {
          // A layout with a pane of them draws it only with the blocks, which take a check.
          if (opened.value.kind === 'ready' && layouts.panes.value.includes('takes')) adding.close()
          else adding.open('vocal')
        }
        // Any longer and the line would take a second row, and the page move under the pointer.
        return { done: `take ${found.name}  ${found.off} off` }
      },
    },
  ]
}
