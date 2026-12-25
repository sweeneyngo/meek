import { computed, ref, shallowRef } from 'vue'
import type { Brain, Impulse, Played } from './brain'
import { BYPASS, type Desk, UNITS, deskFor, settingsFrom, untouched, uses, withUnit, without } from './desk'
import { type Glide, animate, between, still } from './glide'
import type { Move, Report, Room, Settings, Unit } from './types'
import { type Verdict, inRender, inSong, judge, shown, tips } from './verdict'

/** Where the rack's settings go to be heard. */
export type Sink = { set: (s: Settings) => void; curve: (gain: Float32Array) => void; room: (sides: Impulse) => void }

const CLOSE: Verdict = { status: 'unknown', word: 'Close' }
/** How often the button sets one unit before it leaves it at that. */
const TRIES = 2
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

type Words = Record<Unit, Verdict>
const each = (word: (u: Unit) => Verdict): Words => ({ eq: word('eq'), comp: word('comp'), room: word('room'), delay: word('delay'), level: word('level') })

type Say = (r: Report, unit: Unit, s: Settings) => Verdict

/** What each unit says before anyone touches it: itself off, with the others where they should be. */
async function firstWords(brain: Brain, goal: Settings, say: Say): Promise<Words> {
  const word = async (unit: Unit) => {
    const rest = without(goal, unit)
    return say((await brain.play(rest)).report, unit, rest)
  }
  return { eq: await word('eq'), comp: await word('comp'), room: await word('room'), delay: await word('delay'), level: await word('level') }
}

/** What is right without a unit doesn't need it. The level then makes up for what that unit no longer does. */
async function trim(brain: Brain, recipe: Settings, fine: Unit[]): Promise<Settings> {
  const spare = fine.filter((u) => uses(recipe, u))
  const rest = spare.reduce(without, recipe)
  return spare.some((u) => u !== 'level') ? brain.solve(without(rest, 'level'), 'level') : rest
}

const hasDelay = (r: Report) => r.delay.status === 'unknown' || r.delay.orig !== null || r.delay.yours !== null
const shape = (r: Room | null) => JSON.stringify(r && [r.decay, r.high_cut, r.low_cut, r.width])

/** Everything that can be changed in a rack: the knobs, which units are out and which were touched, and the volume moves in use. */
export type Setup = { desk: Desk; out: ReadonlySet<Unit>; live: ReadonlySet<Unit>; moves: Move[] }

/** What someone has set. The knobs of a unit nobody has touched do nothing yet, and meek may still move them. */
const setBy = ({ desk, out, live, moves }: Setup) =>
  UNITS.map((u) => {
    const knobs = u === 'level' ? [desk.level, desk.riding && moves] : desk[u]
    return [out.has(u), live.has(u) && knobs]
  })
export const isSame = (a: Setup, b: Setup) => same(setBy(a), setBy(b))

export type Action = { kind: 'in' | 'fix' | 'next' | 'render' | 'done'; unit: Unit }

/**
 * The rack: your vocal, where every knob is, and how close each unit brings it. To the others, a unit nobody
 * has touched counts as set right, so that setting one never undoes another. Only the level goes by what you
 * hear: everything before it moves it, and it comes last.
 */
export async function openRack(brain: Brain, sink: Sink, rig: ArrayBuffer, glide: Glide = animate) {
  const original = await brain.open(rig)
  const recipe = await brain.recipe()
  const after = (await brain.play(recipe)).report
  const bare = await brain.play(BYPASS, true)
  const own = each((u) => judge(bare.report, u))
  /** Your render with only its tone put right. What is still too much then was too much before it came here. */
  const toned = (await brain.play({ ...BYPASS, eq: recipe.eq })).report
  const render = each((u) => inSong(judge(toned, u)))
  /** Echoes fill the rests of a dry voice too, but it stays dry until it gets a reverb. */
  const say: Say = (r, u, s) => {
    const now = judge(r, u)
    return now.status === 'fix' && inSong(own[u]).word === 'Dry' && !uses(s, u) ? inSong(own[u]) : now
  }
  const first = await firstWords(brain, recipe, say)
  const fine = UNITS.filter((u) => inSong(first[u]).status === 'ok')
  const goal = await trim(brain, recipe, fine)
  const target = deskFor(goal)
  const start = untouched(target)
  const units = UNITS.filter((u) => u !== 'delay' || hasDelay(after))
  const opening = () => units.find((u) => inSong(first[u]).status === 'fix' && uses(goal, u)) ?? 'eq'
  const opened = (): Words => ({ ...first, level: own.level })

  const desk = shallowRef(start)
  const marks = shallowRef(target)
  const live = shallowRef<ReadonlySet<Unit>>(new Set(fine))
  const out = shallowRef<ReadonlySet<Unit>>(new Set())
  const verdicts = shallowRef(opened())
  const open = ref<Unit>(opening())
  const band = ref(0)
  const error = ref<string | null>(null)
  /** The volume moves in use, and the ones that would fit now. */
  const moves = shallowRef(goal.moves)
  let fitting = goal.moves
  /** The unit that is turning by itself, and where to. */
  let turning: { unit: Unit; to: Desk } | null = null
  /** The unit the button was pressed for, until it is known where its knobs go. */
  let aiming: Unit | null = null
  let stopGlide: () => void = still
  /** Runs once the knobs that turn by themselves stand still, wherever that is. */
  let landed: () => void = still
  let hand = 0
  /** What meek is matching, one unit after another. `only` is for a single one. */
  const matching = shallowRef<{ only: Unit | undefined } | null>(null)

  /** Whatever meek was turning, or about to turn, stays where it is. */
  function halt(): number {
    stopGlide()
    turning = null
    aiming = null
    landed()
    return ++hand
  }

  /** Takes the knobs away from meek, and a match is over. */
  function take() {
    matching.value = null
    halt()
  }

  /** Puts what went wrong on screen. */
  function fail(e: unknown): null {
    error.value = e instanceof Error ? e.message : String(e)
    return null
  }

  const heard = () => settingsFrom((u) => (out.value.has(u) ? null : desk.value), moves.value)
  const judged = () =>
    settingsFrom((u) => {
      if (!live.value.has(u)) return target
      return out.value.has(u) ? null : desk.value
    }, moves.value)

  const played = shallowRef<Played>(bare)
  sink.set(heard())
  sink.curve(bare.gain)

  let asked = 0
  let answered = 0
  let busy = false
  let sounding = shape(null)

  async function measure() {
    answered = asked
    const [now, all] = [heard(), judged()]
    const mine = await brain.play(now, !same(now, all))
    played.value = mine
    sink.curve(mine.gain)
    const { report } = same(now, all) ? mine : await brain.play(all)
    const word = (u: Unit) => (live.value.has(u) ? say(report, u, all) : first[u])
    verdicts.value = { ...each(word), level: judge(mine.report, 'level') }
    if (now.room && shape(now.room) !== sounding) {
      sounding = shape(now.room)
      sink.room(await brain.impulse(now.room))
    }
  }

  /** Ends once nothing is left to measure. */
  let measuring = Promise.resolve()

  /** Measures again. While one answer is on its way, only the latest of the changes behind it counts. */
  function refresh(): Promise<void> {
    sink.set(heard())
    asked += 1
    if (!busy) measuring = catchUp()
    return measuring
  }

  async function catchUp() {
    busy = true
    try {
      while (answered !== asked) await measure()
      error.value = null
    } catch (e) {
      fail(e)
    }
    busy = false
  }

  function put(next: Desk) {
    desk.value = next
    band.value = Math.min(band.value, next.eq.length - 1)
  }

  function change(next: Desk, unit: Unit) {
    put(next)
    live.value = new Set([...live.value, unit])
    void refresh()
  }

  let aims = 0
  /** Works out where a unit's knobs belong, given how the others are set. False if it fails or a newer question overtakes it. */
  async function aim(unit: Unit): Promise<boolean> {
    const mine = ++aims
    const rest = without(unit === 'level' ? heard() : judged(), unit)
    const to = same(rest, without(goal, unit)) ? goal : await brain.solve(rest, unit).catch(fail)
    if (!to || mine !== aims) return false
    marks.value = withUnit(marks.value, unit, deskFor(to))
    if (unit === 'level') fitting = to.moves
    if (!desk.value.riding) moves.value = fitting
    if (!live.value.has(unit)) put(withUnit(desk.value, unit, untouched(deskFor(to))))
    return true
  }

  /** Every state a unit has been set in: there it can't do any better. */
  const settled = shallowRef(new Set<string>())
  const state = (u: Unit) => `${u} ${live.value.has(u)} ${JSON.stringify(u === 'level' ? heard() : without(judged(), 'level'))}`
  /** How often each unit was set since you last turned something. Two that upset each other would go on for ever. */
  const times = shallowRef<Partial<Record<Unit, number>>>({})
  const tired = (u: Unit) => u !== 'level' && (times.value[u] ?? 0) >= TRIES
  const better = (u: Unit) => !tired(u) && !settled.value.has(state(u)) && (u === 'level' || live.value.has(u) || uses(goal, u))
  const helps = (u: Unit) => inSong(verdicts.value[u]).status === 'fix' && better(u)
  const adds = (u: Unit) => uses(settingsFrom((x) => (x === u ? desk.value : null), moves.value), u)
  /** What nothing here can put right: one part by itself, or too much of something your render already has. */
  const stuck = (u: Unit) => !helps(u) && !out.value.has(u) && (verdicts.value[u].song !== undefined || (inRender(render[u], verdicts.value[u]) && !adds(u)))
  const close = (u: Unit) => verdicts.value[u].near === true && !helps(u) && !stuck(u)
  /** Whether there is anything to set this unit by. Without it, its marks would be made up. */
  const known = (u: Unit) => inSong(verdicts.value[u]).status !== 'unknown'
  /** While a unit can still do something about the song, that comes before a part. */
  const words = computed(() => each((u) => (close(u) ? CLOSE : shown(verdicts.value[u], helps(u)))))
  /** Units that have been on screen: what a stuck one asks for only has to be read once. */
  const seen = shallowRef(new Set([opening()]))
  const waits = (u: Unit) => !out.value.has(u) && (helps(u) || (stuck(u) && !seen.value.has(u)))

  const action = computed<Action>(() => {
    const unit = open.value
    if (out.value.has(unit)) return { kind: 'in', unit }
    if (helps(unit)) return { kind: 'fix', unit }
    const at = units.indexOf(unit)
    const next = [...units.slice(at + 1), ...units.slice(0, at)].find(waits)
    if (next) return { kind: 'next', unit: next }
    return { kind: units.some(stuck) ? 'render' : 'done', unit }
  })

  function arrive({ unit, to }: { unit: Unit; to: Desk }) {
    turning = null
    change(withUnit(desk.value, unit, to), unit)
    settled.value = new Set([...settled.value, state(unit)])
    times.value = { ...times.value, [unit]: (times.value[unit] ?? 0) + 1 }
    landed()
  }

  /** Puts the knobs that are still turning where they are going. */
  function finish() {
    const left = turning
    halt()
    if (left) arrive(left)
  }

  /** A match goes on while you look at another unit. */
  function show(unit: Unit) {
    if (!matching.value) finish()
    open.value = unit
    seen.value = new Set([...seen.value, unit])
    band.value = 0
    if (!matching.value) void aim(unit)
  }

  function flip(unit: Unit) {
    if (matching.value) take()
    const next = new Set(out.value)
    if (!next.delete(unit)) next.add(unit)
    out.value = next
    times.value = {}
    void refresh().then(() => (unit === open.value ? undefined : aim(open.value)))
  }

  /** Pressed again it doesn't start over: it waits for its answer, or goes straight to the end. It answers once the knobs turn, and `end` is when they stand still. */
  async function fix(unit: Unit): Promise<{ end: Promise<void> } | null> {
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
    const end = new Promise<void>((resolve) => (landed = resolve))
    if (unit === 'level') moves.value = fitting
    const [from, to] = [desk.value, marks.value]
    turning = { unit, to }
    stopGlide = glide((at) => (at < 1 ? change(between(from, to, unit, at), unit) : arrive({ unit, to })))
    return { end }
  }

  /** Whether a match would set this unit. One that is out stays out. */
  const fits = (unit: Unit) => !out.value.has(unit) && helps(unit)

  /** Does what the big button offers for every unit in turn, until none is left that gets closer, or for one of them. It answers whether it came to its end: someone may take the knobs, or go to another song. */
  async function match(only?: Unit): Promise<boolean> {
    take()
    const mine = { only }
    matching.value = mine
    await measuring
    for (let next = only ?? units.find(fits); next; next = only ? undefined : units.find(fits)) {
      const turn = await fix(next)
      await turn?.end
      await measuring
      if (matching.value !== mine) return false
      if (!turn) break
    }
    if (matching.value !== mine) return false
    matching.value = null
    void aim(open.value)
    return true
  }

  const now = (): Setup => ({ desk: desk.value, out: out.value, live: live.value, moves: moves.value })

  /** Puts everything where it was. */
  function go(to: Setup) {
    take()
    times.value = {}
    out.value = to.out
    live.value = to.live
    moves.value = to.moves
    put(to.desk)
    void refresh()
    void aim(open.value)
  }

  function reset() {
    take()
    aims += 1
    desk.value = start
    marks.value = target
    fitting = goal.moves
    moves.value = fitting
    live.value = new Set(fine)
    out.value = new Set()
    settled.value = new Set()
    times.value = {}
    open.value = opening()
    seen.value = new Set([open.value])
    band.value = 0
    void refresh()
  }

  return {
    units,
    original,
    tips: tips(after),
    desk,
    marks,
    out,
    words,
    played,
    open,
    band,
    error,
    action,
    matched: computed(() => units.every((u) => words.value[u].status !== 'fix')),
    moves: computed(() => (desk.value.riding ? moves.value : [])),
    stuck,
    known,
    turn: (next: Desk, unit: Unit) => {
      take()
      times.value = {}
      change(next, unit)
    },
    show,
    flip,
    fix,
    fits,
    match,
    matching,
    stop: take,
    reset,
    now,
    go,
    /** Stops a knob that is still turning by itself. */
    close: take,
  }
}

export type Rack = Awaited<ReturnType<typeof openRack>>
