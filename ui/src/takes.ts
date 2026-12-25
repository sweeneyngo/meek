/** The checks there have been of one song: how much each was off, by how much, and whether that is closer than the one before. To look at only, so your last check stays what your blocks are set by. */
import { type Ref, computed, shallowRef } from 'vue'
import { type Command, listed } from './line'
import type { Page } from './page'
import { type Reading, readings } from './readings'
import type { Song, Take } from './types'

/** One reading that was off in this check or in the one before. */
export type Off = { label: string; now: string; was: string }
export type Looked = { n: number; time: string; off: number; since: string; rows: Off[]; before: number | null }

/** How far off one reading is, in few words. */
function far({ status, apart, sticks, yours, theirs, unit }: Reading): string {
  if (status === 'unknown') return 'by ear'
  if (status === 'ok') return 'close enough'
  if (sticks !== undefined) return `${sticks} sticks out`
  if (apart !== undefined) return apart
  const of = (v: string) => (v === 'none' ? v : `${v} ${unit}`)
  return theirs === '' ? `${of(yours)} apart` : `${of(yours)}, original ${of(theirs)}`
}

const offIn = (all: readonly Reading[]) => all.filter(({ status }) => status === 'fix').length

/** A reading meek can't tell in one of the two is neither closer nor further, so it isn't counted. */
function since(now: readonly Reading[], before: readonly Reading[], n: number): string {
  const pairs = now.map((one, i) => [one, before[i] ?? one] as const)
  const told = pairs.filter(([a, b]) => a.status !== 'unknown' && b.status !== 'unknown')
  const more = offIn(told.map(([a]) => a)) - offIn(told.map(([, b]) => b))
  const said = more === 0 ? `as many off as take ${n}` : `${Math.abs(more)} ${more < 0 ? 'fewer' : 'more'} off than take ${n}`
  // The two rows count everything that is off, so where one of those is left out here, say so.
  const unsure = pairs.filter((pair) => !told.includes(pair) && offIn(pair) > 0).length
  return unsure > 0 ? `${said}, not counting ${unsure} by ear` : said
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

function looked(takes: readonly Take[]): Looked[] {
  const read = takes.map(({ report }) => readings(report))
  return takes.map(({ n, time }, i) => {
    const [now = [], before = null, last] = [read[i], read[i - 1], takes[i - 1]]
    // The oldest one there is need not be the first: only the last twelve come, and one may not be readable.
    const alone = n === 1 ? 'the first' : ''
    const change = before && last ? since(now, before, last.n) : alone
    return { n, time, off: offIn(now), since: change, rows: rowsOf(now, before), before: last?.n ?? null }
  })
}

/** How one check did, in a line. */
export const summed = ({ off, since: change }: Looked) => [`${off} off`, change].filter(Boolean).join(', ')

/** The demo has its one check and no list of them. */
const takesOf = ({ takes, check, report }: Song): readonly Take[] => takes ?? (check && report ? [{ n: 1, time: check.time, report }] : [])

export function createTakes(song: Readonly<Ref<Song | null>>) {
  /** Which one you look at, of the song as it was then. A new check or other parts bring you back to the last. */
  const picked = shallowRef<{ of: Song; n: number } | null>(null)
  /** Oldest first. */
  const list = computed(() => (song.value ? looked(takesOf(song.value)) : []))
  const shown = computed(() => list.value.find(({ n }) => picked.value?.of === song.value && picked.value.n === n) ?? list.value.at(-1))
  function look(n: number) {
    if (song.value) picked.value = { of: song.value, n }
  }
  return { list, shown, look }
}
export type Takes = ReturnType<typeof createTakes>

export function takeCommands({ takes, layouts, adding, opened }: Page): Command[] {
  const about = () => takes.list.value.map((one) => ({ name: String(one.n), about: summed(one) }))
  return [
    {
      verb: 'take',
      takes: '<n>',
      about: 'how close an earlier check came. your last one stays',
      needs: () => (takes.list.value.length > 0 ? undefined : 'a check first: drop your vocal'),
      choices: about,
      now: () => takes.shown.value && String(takes.shown.value.n),
      run(value) {
        const found = takes.list.value.find(({ n }) => String(n) === value)
        if (!found) return `there is take ${listed(takes.list.value.map(({ n }) => String(n)))}`
        takes.look(found.n)
        // Where there is no pane of them, they stand under your vocal. A layout with one draws it only with the blocks, which take a check.
        if (opened.value.kind === 'ready' && layouts.panes.value.includes('takes')) adding.close()
        // Opened again, the pane would take the focus off the row you just pressed.
        else if (adding.shown.value !== 'vocal') adding.open('vocal')
        return { done: `take ${found.n}  ${summed(found)}` }
      },
    },
  ]
}
