import { type Ref, computed, ref, shallowRef } from 'vue'
import type { Brain, Impulse, Played } from './brain'
import { type Block, type Chain, ID, UNITS, blockIn, movesIn, ridden, setIn, ownOf, soundOf, toSettings, turnedOff, untouched, withMoves, withOwn, withSets, works } from './chain'
import { type Desk, deskOf, turned } from './desk'
import { type Words, each, firstHeard, isRight, same, uses } from './goal'
import { type Glide, animate, between, still } from './glide'
import type { Band, Report, Room, Unit } from './types'
import { type Verdict, inRender, inSong, judge, shown, tips } from './verdict'

/** Where the chain goes to be heard. It must take any: a turn that stops halfway would leave a match without an end. */
export type Sink = { set: (chain: Chain) => void; curve: (gain: Float32Array) => void; room: (sides: Impulse) => void }

const CLOSE: Verdict = { status: 'unknown', word: 'Close' }
/** How often a match sets one unit before it leaves it at that. */
const TRIES = 2

const hasDelay = (r: Report) => r.delay.status === 'unknown' || r.delay.orig !== null || r.delay.yours !== null
const shape = (r: Room | null) => JSON.stringify(r && [r.decay, r.high_cut, r.low_cut, r.width])

/** Which band is chosen once `was` is `now`: the same as before, also where one ahead of it went. By hand it is the only one that is new or changed, so that a typed one is in hand too. */
function chosenIn(now: readonly Band[], was: readonly Band[], at: number, isByHand: boolean): number {
  const [came, ...more] = now.filter((one) => !was.includes(one))
  const chosen = isByHand && came && more.length === 0 ? came : was[at]
  const place = now.findIndex((one) => one === chosen)
  return place < 0 ? Math.min(at, now.length - 1) : place
}

/** What a hand can have set: a block, or a fader's volume moves. Of a fader, the block itself is only its level. */
type Mine = Unit | 'moves'
/** Everything that can be changed in a rack: the chain, which of its units were touched, and what is yours because your hand was the last to turn it. */
export type Setup = { chain: Chain; live: ReadonlySet<Unit>; yours: ReadonlySet<Mine> }

/** What is yours after your hand has turned `was` to `b`. Volume moves are yours while they are off: once they are on again, it is meek that finds them. */
function taken(yours: ReadonlySet<Mine>, was: Block, b: Block): ReadonlySet<Mine> {
  if (was.unit !== 'level' || b.unit !== 'level') return new Set([...yours, b.unit])
  const mine = was.set.level === b.set.level ? yours : new Set([...yours, b.unit])
  if (was.set.riding === b.set.riding) return mine
  return b.set.riding ? new Set([...mine].filter((one) => one !== 'moves')) : new Set([...mine, 'moves' as const])
}
/** What is yours after meek has turned a block. */
const given = (yours: ReadonlySet<Mine>, u: Unit) => new Set([...yours].filter((one) => one !== u && !(u === 'level' && one === 'moves')))

/** What someone has set. The knobs of a unit nobody has touched do nothing yet, and meek may still move them. */
const setBy = ({ chain, live }: Setup, u: Unit) =>
  chain.filter(({ unit }) => unit === u).map((b) => [b.on, live.has(u) && [b.unit === 'level' ? [b.set.level, b.set.riding && b.set.moves] : b.set, ownOf(b)]])
/** Whether two setups are the same to look at and to hear. Whose a block is makes no difference, so it is no step to undo by itself. */
export const isSame = (a: Setup, b: Setup, units: readonly Unit[] = UNITS) => units.every((u) => same(setBy(a, u), setBy(b, u)))

/**
 * The rack: your vocal, where every knob is, and how close each unit brings it. To the others, a unit nobody
 * has touched counts as set right, so that setting one never undoes another. Only the level goes by what you
 * hear: everything before it moves it, and it comes last.
 */
export async function openRack(brain: Brain, sink: Sink, rig: ArrayBuffer, glide: Glide = animate) {
  const { original, after, bare, own, render, say, first, fine, goal: five } = await firstHeard(brain, rig)
  /** Where neither voice has an echo, the chain has none. */
  const goal: Chain = five.filter(({ unit }) => unit !== 'delay' || hasDelay(after))
  /** How everything was before anyone turned anything. */
  const start: Setup = { chain: untouched(goal), live: new Set(fine), yours: new Set() }
  const units = goal.map(({ unit }) => unit)
  const opened = (): Words => ({ ...first, level: own.level })

  const chain = shallowRef(start.chain)
  /** The same blocks where meek would set them. A fader's moves in here are the ones that would fit now. */
  const marks = shallowRef(goal)
  const live = shallowRef(start.live)
  const yours = shallowRef(start.yours)
  const at = (u: Unit) => blockIn(chain.value, ID[u])
  /** What core's last answers say of each unit. */
  const verdicts = shallowRef(opened())
  const open = ref<Unit>(units.find((u) => inSong(first[u]).status === 'fix' && uses(goal, u)) ?? 'eq')
  const band = ref(0)
  const error = ref<string | null>(null)
  /** The unit that is turning by itself, and where to. */
  let turning: { unit: Unit; to: Desk } | null = null
  /** The unit that was asked for, until it is known where its knobs go. */
  let aiming: Unit | null = null
  let stopGlide: () => void = still
  /** Runs once the knobs that turn by themselves stand still, wherever that is. */
  let landed: (isThere: boolean) => void = still
  let hand = 0
  /** What meek is matching, one unit after another. `only` is for a single one. */
  const matching = shallowRef<{ only: Unit | undefined } | null>(null)

  /** Whatever meek was turning, or about to turn, stays where it is. */
  function halt(): number {
    stopGlide()
    turning = null
    aiming = null
    landed(false)
    return ++hand
  }

  /** Takes the knobs away from meek, and a match is over. */
  function take() {
    matching.value = null
    halt()
  }

  let failures = 0
  /** Puts what went wrong on screen. */
  function fail(e: unknown): null {
    failures += 1
    error.value = e instanceof Error ? e.message : String(e)
    return null
  }

  /** What the units are judged by: the chain, with all that nobody has touched on and set right. The volume moves are the ones you have. */
  const judged = () => withMoves(chain.value.map((b) => (live.value.has(b.unit) ? b : blockIn(goal, b.id))), movesIn(chain.value))

  const played = shallowRef<Played>(bare)
  /** The report to count and list. While knobs turn by themselves it waits for the words, or it would say that nothing is off before they do. */
  const counted = shallowRef(bare.report)
  sink.set(chain.value)
  sink.curve(bare.gain)

  let asked = 0
  let answered = 0
  let busy = false
  let sounding = shape(null)

  /** What is heard now, then the words. While knobs turn by themselves the words wait until they arrive: on the way each would be out of date at once. */
  async function measure() {
    answered = asked
    const isOnTheWay = turning !== null
    const [now, all] = [chain.value, judged()]
    const isHeard = same(soundOf(now), soundOf(all))
    const mine = await brain.play(now, isOnTheWay || !isHeard)
    played.value = mine
    sink.curve(mine.gain)
    const { room } = toSettings(now)
    if (room && shape(room) !== sounding) {
      sounding = shape(room)
      sink.room(await brain.impulse(room))
    }
    if (isOnTheWay) return
    counted.value = mine.report
    const { report } = isHeard ? mine : await brain.play(all)
    const word = (u: Unit) => (live.value.has(u) ? say(report, u, all) : first[u])
    verdicts.value = { ...each(word), level: judge(mine.report, 'level') }
  }

  /** Ends once nothing is left to measure. */
  let measuring = Promise.resolve()

  /** Measures again. While one answer is on its way, only the latest of the changes behind it counts. */
  function refresh(): Promise<void> {
    sink.set(chain.value)
    asked += 1
    if (!busy) measuring = catchUp()
    return measuring
  }

  async function catchUp() {
    busy = true
    const before = failures
    try {
      while (answered !== asked) await measure()
      // What another question failed at meanwhile is still to be read.
      if (before === failures) error.value = null
    } catch (e) {
      fail(e)
    }
    busy = false
  }

  function put(next: Chain, isByHand = false) {
    band.value = chosenIn(setIn(next, 'eq'), setIn(chain.value, 'eq'), band.value, isByHand)
    chain.value = next
  }

  /** Turns one unit's knobs to where they are on `next`. `isOut` is for a send that your hand has turned off. */
  function change(next: Desk, unit: Unit, isByHand = false, isOut = false) {
    const was = at(unit)
    // What meek has worked out for the parts goes with the knobs that it turns.
    const knobs = turned(isByHand ? was : withOwn(was, blockIn(marks.value, ID[unit])), next)
    const to = isOut ? turnedOff(knobs) : knobs
    if (!same(was.set, to.set) || to !== knobs) yours.value = isByHand ? taken(yours.value, was, to) : given(yours.value, unit)
    put(withSets(chain.value, [to]), isByHand)
    live.value = new Set([...live.value, unit])
    void refresh()
  }

  /** Where a unit's knobs belong, given how the others are set. */
  async function belongs(unit: Unit, others = unit === 'level' ? chain.value : judged()): Promise<Block> {
    return isRight(others, goal, ID[unit]) ? blockIn(goal, ID[unit]) : brain.solve(others, ID[unit])
  }

  /** What `fix` would make of a unit now, and what meek would hear then. Nothing turns. */
  async function preview(unit: Unit): Promise<{ to: Desk; report: Report }> {
    const from = chain.value
    const goes = await belongs(unit)
    // The knobs are those it was worked out for, but a block switched off meanwhile is off.
    const to = withSets(chain.value, withSets(from, [goes]))
    return { to: deskOf(to), report: (await brain.play(to)).report }
  }

  /** Has the volume moves that would fit now in use. */
  function ride() {
    const moves = movesIn(marks.value)
    // A new chain has the review work everything out again.
    if (moves !== movesIn(chain.value)) chain.value = withMoves(chain.value, moves)
  }

  let aims = 0
  /** Moves a unit's marks to where its knobs belong. False if it fails or a newer question overtakes it. */
  async function aim(unit: Unit): Promise<boolean> {
    const mine = ++aims
    const to = await belongs(unit).catch(fail)
    if (!to || mine !== aims) return false
    marks.value = withSets(marks.value, [to])
    if (!setIn(chain.value, 'level').riding) ride()
    if (!live.value.has(unit)) put(withSets(chain.value, untouched([to])))
    return true
  }

  /** Every state a unit has been set in: there it can't do any better. */
  const settled = shallowRef(new Set<string>())
  const state = (u: Unit) => `${u} ${live.value.has(u)} ${JSON.stringify(soundOf(u === 'level' ? chain.value : judged().filter(({ unit }) => unit !== 'level')))}`
  /** How often each unit was set since you last turned something. Two that upset each other would go on for ever. */
  const times = shallowRef<Partial<Record<Unit, number>>>({})
  const tired = (u: Unit) => u !== 'level' && (times.value[u] ?? 0) >= TRIES
  const better = (u: Unit) => !tired(u) && !settled.value.has(state(u)) && (u === 'level' || live.value.has(u) || uses(goal, u))
  const helps = (u: Unit) => inSong(verdicts.value[u]).status === 'fix' && better(u)
  /** What nothing here can put right: one part by itself, or too much of something your render already has. */
  const stuck = (u: Unit) => !helps(u) && at(u).on && (verdicts.value[u].song !== undefined || (inRender(render[u], verdicts.value[u]) && !works(at(u))))
  const close = (u: Unit) => verdicts.value[u].near === true && !helps(u) && !stuck(u)
  /** Whether there is anything to set this unit by. Without it, its marks would be made up. */
  const known = (u: Unit) => inSong(verdicts.value[u]).status !== 'unknown'
  /** While a unit can still do something about the song, that comes before a part. */
  const words = computed(() => each((u) => (close(u) ? CLOSE : shown(verdicts.value[u], helps(u)))))

  function arrive({ unit, to }: { unit: Unit; to: Desk }) {
    turning = null
    change(to, unit)
    const [mine, before] = [state(unit), times.value]
    // Counted with the words that core has for it now. By those from before the turn, it would be 'Close' until then.
    void measuring.then(() => {
      settled.value = new Set([...settled.value, mine])
      if (times.value === before) times.value = { ...before, [unit]: (before[unit] ?? 0) + 1 }
    })
    landed(true)
  }

  /** Leaves the knobs where they are now. Halfway there they have no words yet. */
  function stop() {
    const isHalfway = turning !== null
    take()
    if (isHalfway) void refresh()
  }

  /** Puts the knobs that are still turning where they are going. */
  function finish() {
    const left = turning
    stopGlide()
    if (left) arrive(left)
    halt()
  }

  /** A match goes on while you look at another unit. */
  function show(unit: Unit) {
    if (!matching.value) finish()
    open.value = unit
    band.value = 0
    if (!matching.value) void aim(unit)
  }

  function flip(unit: Unit) {
    if (matching.value) take()
    chain.value = chain.value.map((b) => (b.unit === unit ? { ...b, on: !b.on } : b))
    times.value = {}
    void refresh().then(() => (unit === open.value ? undefined : aim(open.value)))
  }

  /** Pressed again it doesn't start over: it waits for its answer, or goes straight to the end. It answers once the knobs turn, and `end` is when they stand still: where they were going, or not. */
  async function fix(unit: Unit): Promise<{ end: Promise<boolean> } | null> {
    if (aiming === unit) return null
    if (turning?.unit === unit) {
      finish()
      return null
    }
    const mine = halt()
    aiming = unit
    const aimed = await aim(unit)
    if (mine !== hand) return null
    aiming = null
    if (!aimed) return null
    const end = new Promise<boolean>((resolve) => (landed = resolve))
    if (unit === 'level') ride()
    const [from, to] = [deskOf(chain.value), deskOf(marks.value)]
    turning = { unit, to }
    stopGlide = glide((x) => (x < 1 ? change(between(from, to, unit, x), unit) : arrive({ unit, to })))
    return { end }
  }

  /** Whether a match would set this unit. One that is out stays out. */
  const fits = (unit: Unit) => at(unit).on && helps(unit)

  /** A match takes the place of another one. A block that one was setting still gets there, also when it isn't known yet where that is. */
  async function begin(only: Unit | undefined) {
    const owed = matching.value && aiming !== only ? aiming : null
    if (matching.value) finish()
    take()
    const mine = { only }
    matching.value = mine
    await measuring
    if (owed && matching.value === mine && (await fix(owed))) finish()
    return mine
  }

  /** Sets one unit and listens again. It answers whether that got there, or with nothing when no knob had to turn. */
  async function turnTo(unit: Unit): Promise<boolean | null> {
    const turn = await fix(unit)
    const isThere = turn ? await turn.end : null
    await measuring
    return isThere
  }

  /** Sets every unit in turn, until none is left that gets closer, or one of them. It answers whether it came to its end: someone may take the knobs, or go to another song. */
  async function match(only?: Unit): Promise<boolean> {
    const mine = await begin(only)
    /** Someone who is quick enough ends it before it has set anything. */
    const goesOn = () => matching.value === mine
    let isThere: boolean | null = null
    for (let next = only ?? units.find(fits); next && goesOn(); next = only ? undefined : units.find(fits)) {
      isThere = await turnTo(next)
      if (isThere === null) break
    }
    if (!goesOn()) return only !== undefined && isThere === true
    matching.value = null
    void aim(open.value)
    return true
  }

  const now = (): Setup => ({ chain: chain.value, live: live.value, yours: yours.value })

  /** Puts everything where it was. */
  function go(to: Setup) {
    take()
    times.value = {}
    live.value = to.live
    yours.value = to.yours
    marks.value = withMoves(marks.value, movesIn(to.chain))
    put(to.chain)
    void refresh()
    void aim(open.value)
  }

  /** The views still go by desks and units. */
  const outside: { desk: Readonly<Ref<Desk>>; marks: Readonly<Ref<Desk>>; out: Readonly<Ref<ReadonlySet<Unit>>> } = {
    desk: computed(() => deskOf(chain.value)),
    // Moves that you switched off can always be given back, also while meek would make none.
    marks: computed(() => ({ ...deskOf(marks.value), ...(yours.value.has('moves') ? { riding: true } : {}) })),
    out: computed(() => new Set(chain.value.filter(({ on }) => !on).map(({ unit }) => unit))),
  }

  return {
    ...outside,
    units,
    original,
    tips: tips(after, toSettings(goal).eq),
    words,
    played,
    counted,
    open,
    band,
    error,
    moves: computed(() => ridden(setIn(chain.value, 'level'))),
    stuck,
    known,
    turn: (next: Desk, unit: Unit, isOut = false) => {
      take()
      times.value = {}
      change(next, unit, true, isOut)
      if (unit !== open.value) void aim(open.value)
    },
    show,
    flip,
    fix,
    fits,
    finish,
    preview,
    match,
    matching,
    stop,
    now,
    go,
    start,
    /** Stops a knob that is still turning by itself. */
    close: take,
  }
}

export type Rack = Awaited<ReturnType<typeof openRack>>
