/** What meek would change, one block at a time. The rack says what: it is what `match` would do. */
import { type Ref, computed, shallowRef, watch } from 'vue'
import { BLOCKS, type Change, changesIn, forYou, leaves } from './blocks'
import { type Rack, type Setup, isSame } from './rack'
import type { Opened, Undo } from './racks'
import { readings } from './readings'
import type { Report, Unit } from './types'

/** `fewer` is how many readings fewer are off once only that is done. Below zero, there are more until the other blocks are set. */
export type Advice = { unit: Unit; name: string; jp: string; changes: Change[]; fewer: number }

/** A knob that turns asks again all the time, so it waits until this many ms were quiet. */
const QUIET = 200

const offIn = (report: Report) => readings(report).filter(({ status }) => status === 'fix').length

/** `isShown` says whether anyone looks: meek only works it out then. */
export function createReview(opened: Readonly<Ref<Opened>>, isShown: Readonly<Ref<boolean>>, quiet = QUIET) {
  const rack = computed(() => (opened.value.kind === 'ready' ? opened.value.rack : null))
  /** Nothing until meek has worked it out for the first time. */
  const found = shallowRef<readonly Advice[] | null>(null)
  /** The blocks you keep as they are, and how that was. Turned after that, a block is up for review again. */
  const mine = shallowRef<{ of: Undo | null; blocks: ReadonlyMap<Unit, Setup> }>({ of: null, blocks: new Map() })
  /** What you keep goes with the way back, which stays when the same take is opened anew. */
  const undo = () => (opened.value.kind === 'ready' ? opened.value.undo : null)
  const isKept = (unit: Unit) => {
    const [now, was] = [rack.value?.now(), mine.value.of === undo() ? mine.value.blocks.get(unit) : undefined]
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
      const changes = next ? changesIn(unit, from, next.to) : []
      if (next && changes.length > 0) all.push({ unit, ...BLOCKS[unit], changes, fewer: offIn(now.played.value.report) - offIn(next.report) })
    }
    found.value = all.toSorted((a, b) => b.fewer - a.fewer)
  }

  watch(rack, () => (found.value = null))
  /** The words are new each time meek has listened again. A match is left to end first. */
  watch(() => (isShown.value && rack.value?.matching.value === null ? rack.value.words.value : null), (words) => (words ? void work() : void (asked += 1)), { immediate: true })

  const advice = computed(() => found.value?.filter(({ unit }) => rack.value?.fits(unit) === true && !isKept(unit)) ?? null)
  const names = computed(() => (rack.value?.units ?? []).filter((unit) => rack.value?.fits(unit) === true && isKept(unit)).map((unit) => BLOCKS[unit].name))
  /** Everything you keep, also what a match would leave alone. */
  const held = computed<ReadonlySet<Unit>>(() => new Set((rack.value?.units ?? []).filter(isKept)))
  function keep(unit: Unit) {
    const now = rack.value?.now()
    if (now) mine.value = { of: undo(), blocks: new Map([...(mine.value.of === undo() ? mine.value.blocks : []), [unit, now]]) }
  }
  /** What there is to say about a block beside the cards, by its name. */
  function about(of: (now: Rack, unit: Unit) => string | undefined) {
    const now = rack.value
    return (now?.units ?? []).flatMap((unit) => {
      const text = now ? of(now, unit) : undefined
      return text === undefined ? [] : [{ name: BLOCKS[unit].name, text }]
    })
  }
  /** What meek can't change. */
  const yours = computed(() => about(forYou))
  /** What it leaves on purpose. While there is a card for the block, that comes first. */
  const left = computed(() => about((now, unit) => (now.fits(unit) ? undefined : leaves(now, unit))))
  /** The one block that is being set. */
  const taking = computed(() => rack.value?.matching.value?.only)
  return { advice, yours, left, kept: names, held, keep, taking }
}
export type Review = ReturnType<typeof createReview>
