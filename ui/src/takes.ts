/** The checks there have been of one song: how much each was off, by how much, and whether that is closer than the one before. To look at only, so your last check stays what your blocks are set by. */
import { type Ref, computed, ref, shallowRef } from 'vue'
import { type Command, OFF, listed, plain } from './line'
import { type Page, first } from './page'
import { type Reading, readings } from './readings'
import type { Song, Take } from './types'

/** One reading that was off in this check or in the one before. */
export type Off = { label: string; now: string; was: string }
export type Looked = { n: number; time: string; off: number; since: string; rows: Off[]; before: number | null }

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
function since(now: readonly Reading[], before: readonly Reading[], n: number): string {
  const more = offIn(now) - offIn(before)
  const said = more === 0 ? `as many as take ${n}` : `${Math.abs(more)} ${more < 0 ? 'fewer' : 'more'} than take ${n}`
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
const summed = ({ off, since: change }: Looked) => [`${off} off`, change].filter(Boolean).join(', ')

/** The demo has its one check and no list of them. */
const takesOf = ({ takes, check, report }: Song): readonly Take[] => takes ?? (check && report ? [{ n: 1, time: check.time, report }] : [])

export function createTakes(song: Readonly<Ref<Song | null>>) {
  /** Which one is open, of the song as it was then. A new check or other parts close it. */
  const picked = shallowRef<{ of: Song; n: number } | null>(null)
  /** Counts the times one was opened, for the page to bring it into view. */
  const looks = ref(0)
  /** Oldest first. */
  const list = computed(() => (song.value ? looked(takesOf(song.value)) : []))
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
    const all = takes.list.value.map((one) => ({ name: String(one.n), about: summed(one) }))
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
      about: 'what was off in an earlier check, or: take off',
      needs,
      // Only the last ones are there, and `take 1` is none of them once they start at 4. It is not take 10 either.
      whole: true,
      choices,
      now: () => (takes.shown.value ? String(takes.shown.value.n) : OFF),
      run(value) {
        // A line that a press left has what came of it after two spaces.
        const name = plain(value.split(/\s{2,}/, 1)[0] ?? '')
        if (name === OFF) return takes.close()
        const found = takes.list.value.find(({ n }) => String(n) === name)
        if (!found) return `there is take ${listed(takes.list.value.map(({ n }) => String(n)))}`
        takes.look(found.n)
        // Your vocal has them under it, so that stays as it is. Opened again, it would take the focus off the row you pressed.
        if (adding.shown.value !== 'vocal') {
          // A layout with a pane of them draws it only with the blocks, which take a check.
          if (opened.value.kind === 'ready' && layouts.panes.value.includes('takes')) adding.close()
          else adding.open('vocal')
        }
        // Any longer and the line would take a second row, and the page move under the pointer.
        return { done: `take ${found.n}  ${found.off} off` }
      },
    },
  ]
}
