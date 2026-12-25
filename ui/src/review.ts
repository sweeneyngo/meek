/** What meek would change on the new page, one block at a time. The rack says what: it is what `match` would do. */
import { type Ref, computed, shallowRef, watch } from 'vue'
import { BLOCKS, type Change, changesIn } from './blocks'
import { type Setup, isSame } from './rack'
import type { Opened } from './racks'
import { readings } from './readings'
import type { Report, Unit } from './types'

/** `fewer` is how many readings that puts right, with the other blocks set too. */
export type Advice = { unit: Unit; name: string; jp: string; changes: Change[]; fewer: number }

/** A knob that turns asks again all the time, so it waits until this many ms were quiet. */
const QUIET = 200

/** Every block moves these, and only the fader sets them. */
const FADERS = ['level', 'swing']
/** One block alone can move a reading that another puts right. So each is counted with the others where they belong. */
function offIn(report: Report, unit: Unit): number {
  return readings(report).filter(({ label, status }) => status === 'fix' && (unit === 'level' || !FADERS.includes(label))).length
}

/** `isShown` says whether anyone looks: meek only works it out then. */
export function createReview(opened: Readonly<Ref<Opened>>, isShown: Readonly<Ref<boolean>>, quiet = QUIET) {
  const rack = computed(() => (opened.value.kind === 'ready' ? opened.value.rack : null))
  /** Nothing until meek has worked it out for the first time. */
  const found = shallowRef<readonly Advice[] | null>(null)
  /** The blocks you keep as they are, and how that was. Turned after that, a block is up for review again. */
  const mine = shallowRef<ReadonlyMap<Unit, Setup>>(new Map())
  const isKept = (unit: Unit) => {
    const [now, was] = [rack.value?.now(), mine.value.get(unit)]
    return now !== undefined && was !== undefined && isSame(was, now, [unit])
  }

  let asked = 0
  async function work() {
    const turn = ++asked
    const isLate = () => turn !== asked
    await new Promise((done) => setTimeout(done, quiet))
    const now = rack.value
    if (isLate() || !now) return
    const all: Advice[] = []
    for (const unit of now.units.filter(now.fits)) {
      const from = now.desk.value
      const next = await now.preview(unit).catch(() => null)
      if (isLate()) return
      if (next) all.push({ unit, ...BLOCKS[unit], changes: changesIn(unit, from, next.to), fewer: offIn(next.before, unit) - offIn(next.after, unit) })
    }
    found.value = all.toSorted((a, b) => b.fewer - a.fewer)
  }

  watch(rack, () => {
    found.value = null
    mine.value = new Map()
  })
  /** The words are new each time meek has listened again. A match is left to end first. */
  watch(() => (isShown.value && rack.value?.matching.value === null ? rack.value.words.value : null), (words) => (words ? void work() : void (asked += 1)), { immediate: true })

  const advice = computed(() => found.value?.filter(({ unit }) => rack.value?.fits(unit) === true && !isKept(unit)) ?? null)
  const names = computed(() => (rack.value?.units ?? []).filter((unit) => rack.value?.fits(unit) === true && isKept(unit)).map((unit) => BLOCKS[unit].name))
  function keep(unit: Unit) {
    const now = rack.value?.now()
    if (now) mine.value = new Map([...mine.value, [unit, now]])
  }
  return { advice, kept: names, keep }
}
export type Review = ReturnType<typeof createReview>
