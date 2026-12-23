import { computed, ref, shallowRef } from 'vue'
import type { Brain, Impulse, Played } from './brain'
import { type Desk, UNITS, deskFor, settingsFrom, untouched, uses, withUnit, without } from './desk'
import { KNOBS, KNOBS_OF, type KnobId, place, scaleOf, valueAt } from './knobs'
import type { Report, Room, Settings, Unit } from './types'
import { type Verdict, extras, judge } from './verdict'

/** Where the rack's settings go to be heard. */
export type Sink = { set: (s: Settings) => void; curve: (gain: Float32Array) => void; room: (sides: Impulse) => void }

/** Calls `step` from 0 to 1 and returns a way to stop it. */
export type Glide = (step: (at: number) => void) => () => void

const SLOW = 900
const CLOSE: Verdict = { status: 'unknown', word: 'Close' }
const still = () => undefined

/** Turns the knobs by themselves, slowly enough to follow with eyes and ears. */
export const animate: Glide = (step) => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    step(1)
    return still
  }
  const begun = performance.now()
  let frame = 0
  const next = (t: number) => {
    const x = Math.min(1, Math.max(0, t - begun) / SLOW)
    step(x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2)
    if (x < 1) frame = requestAnimationFrame(next)
  }
  frame = requestAnimationFrame(next)
  return () => cancelAnimationFrame(frame)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** One unit's knobs part of the way from `a` to `b`. */
export function between(a: Desk, b: Desk, unit: Unit, at: number): Desk {
  if (at >= 1) return withUnit(a, unit, b)
  const eq = b.eq.map((band, i) => {
    const was = a.eq[i]
    return was?.kind === band.kind ? { ...band, freq: was.freq, gain: was.gain } : { ...band, gain: 0 }
  })
  const start = unit === 'eq' ? { ...a, eq } : a
  const move = (d: Desk, id: KnobId, i: number) => {
    const { get, set } = KNOBS[id]
    const scale = scaleOf(id, get(b, i))
    const [x, y] = [place(scale, get(start, i)), place(scale, get(b, i))]
    return set(d, valueAt(scale, x + (y - x) * at), i)
  }
  const bands = unit === 'eq' ? eq.map((_, i) => i) : [0]
  return bands.reduce((d, i) => KNOBS_OF[unit].reduce((e, id) => move(e, id, i), d), start)
}

type Words = Record<Unit, Verdict>
const each = (word: (u: Unit) => Verdict): Words => ({ eq: word('eq'), comp: word('comp'), room: word('room'), delay: word('delay'), level: word('level') })

/** What each unit says before anyone touches it: itself off, with the others where they should be. */
async function firstWords(brain: Brain, goal: Settings): Promise<Words> {
  const word = async (unit: Unit) => judge((await brain.play(without(goal, unit))).report, unit)
  return { eq: await word('eq'), comp: await word('comp'), room: await word('room'), delay: await word('delay'), level: await word('level') }
}

const hasDelay = (r: Report) => r.delay.orig !== null || r.delay.yours !== null
const shape = (r: Room | null) => JSON.stringify(r && [r.decay, r.high_cut, r.low_cut, r.width])

export type Action = { kind: 'in' | 'fix' | 'next' | 'render' | 'done'; unit: Unit }

/**
 * The rack: your vocal, where every knob is, and how close each unit brings it. To the others, a unit nobody
 * has touched counts as set right, so that setting one never undoes another. Only the level goes by what you
 * hear: everything before it moves it, and it comes last.
 */
export async function openRack(brain: Brain, sink: Sink, rig: ArrayBuffer, glide: Glide = animate) {
  const original = await brain.open(rig)
  const goal = await brain.recipe()
  const matched = (await brain.play(goal)).report
  const first = await firstWords(brain, goal)
  const target = deskFor(goal)
  const start = untouched(target)
  const units = UNITS.filter((u) => u !== 'delay' || hasDelay(matched))
  const right = () => new Set(UNITS.filter((u) => first[u].status === 'ok'))
  const opening = () => units.find((u) => first[u].status === 'fix' && uses(goal, u)) ?? 'eq'
  const bare = await brain.play(settingsFrom(() => start, []))
  const opened = (): Words => ({ ...first, level: judge(bare.report, 'level') })

  const desk = shallowRef(start)
  const marks = shallowRef(target)
  const live = shallowRef(right())
  const out = shallowRef(new Set<Unit>())
  const verdicts = shallowRef(opened())
  const open = ref<Unit>(opening())
  const band = ref(0)
  const error = ref<string | null>(null)
  let moves = goal.moves
  let stopGlide: () => void = still

  const heard = () => settingsFrom((u) => (out.value.has(u) ? null : desk.value), moves)
  const judged = () =>
    settingsFrom((u) => {
      if (!live.value.has(u)) return target
      return out.value.has(u) ? null : desk.value
    }, moves)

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
    const mine = await brain.play(now)
    played.value = mine
    sink.curve(mine.gain)
    const { report } = same(now, all) ? mine : await brain.play(all)
    const word = (u: Unit) => (live.value.has(u) ? judge(report, u) : first[u])
    verdicts.value = { ...each(word), level: judge(mine.report, 'level') }
    if (now.room && shape(now.room) !== sounding) {
      sounding = shape(now.room)
      sink.room(await brain.impulse(now.room))
    }
  }

  /** Measures again. While one answer is on its way, only the latest of the changes behind it counts. */
  async function refresh() {
    sink.set(heard())
    asked += 1
    if (busy) return
    busy = true
    try {
      while (answered !== asked) await measure()
      error.value = null
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    }
    busy = false
  }

  function change(next: Desk, unit: Unit) {
    desk.value = next
    live.value = new Set([...live.value, unit])
    void refresh()
  }

  let aims = 0
  /** Works out where a unit's knobs belong, given how the others are set. */
  async function aim(unit: Unit) {
    const mine = ++aims
    const rest = without(unit === 'level' ? heard() : judged(), unit)
    const to = same(rest, without(goal, unit)) ? goal : await brain.solve(rest, unit)
    if (mine !== aims) return
    marks.value = withUnit(marks.value, unit, deskFor(to))
    if (unit === 'level') moves = to.moves
    if (!live.value.has(unit)) desk.value = withUnit(desk.value, unit, untouched(deskFor(to)))
  }

  /** The settings each unit was last set in: as long as they hold, it can't do any better. */
  const best = shallowRef<Partial<Record<Unit, string>>>({})
  const around = (u: Unit) => JSON.stringify(u === 'level' ? heard() : without(heard(), 'level'))
  const helps = (u: Unit) => verdicts.value[u].status === 'fix' && best.value[u] !== around(u) && (u === 'level' || live.value.has(u) || uses(goal, u))
  const adds = (u: Unit) => uses(settingsFrom((x) => (x === u ? desk.value : null), moves), u)
  const close = (u: Unit) => verdicts.value[u].status === 'fix' && !helps(u) && adds(u)
  const words = computed(() => each((u) => (close(u) ? CLOSE : verdicts.value[u])))
  /** Too much of something your render already has, which nothing here can take away. */
  const stuck = (u: Unit) => words.value[u].status === 'fix' && !helps(u) && !out.value.has(u)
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

  function show(unit: Unit) {
    stopGlide()
    open.value = unit
    seen.value = new Set([...seen.value, unit])
    band.value = 0
    void aim(unit)
  }

  function flip(unit: Unit) {
    const next = new Set(out.value)
    if (!next.delete(unit)) next.add(unit)
    out.value = next
    void refresh().then(() => (unit === open.value ? undefined : aim(open.value)))
  }

  async function fix(unit: Unit) {
    stopGlide()
    await aim(unit)
    const [from, to] = [desk.value, marks.value]
    stopGlide = glide((at) => {
      change(between(from, to, unit, at), unit)
      if (at >= 1) best.value = { ...best.value, [unit]: around(unit) }
    })
  }

  function reset() {
    stopGlide()
    aims += 1
    desk.value = start
    marks.value = target
    moves = goal.moves
    live.value = right()
    out.value = new Set()
    best.value = {}
    open.value = opening()
    seen.value = new Set([open.value])
    band.value = 0
    void refresh()
  }

  return {
    units,
    original,
    notes: extras(matched),
    highpass: matched.voice.highpass,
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
    moves: () => (desk.value.riding ? moves : []),
    stuck,
    turn: (next: Desk, unit: Unit) => {
      stopGlide()
      change(next, unit)
    },
    show,
    flip,
    fix,
    reset,
    /** Stops a knob that is still turning by itself. */
    close: () => stopGlide(),
  }
}

export type Rack = Awaited<ReturnType<typeof openRack>>
