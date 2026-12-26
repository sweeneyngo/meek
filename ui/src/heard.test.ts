import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { type Impulse, createBrain } from './brain'
import { FIVE, ID, fromSettings, toSettings } from './chain'
import { installAudio } from './fake-audio'
import { page } from './fake-page'
import { fakeSong } from './fake-song'
import { song, tick } from './fixtures'
import { createRacks } from './racks'
import { loadRig } from './rig'
import type { Call, Reply } from './rig.worker'
import type { Settings } from './types'

const wasm = new Uint8Array(readFileSync(new URL('./meek.wasm', import.meta.url))).buffer

/** How many questions core hasn't answered yet. */
let waiting = 0
/** What `rig.worker` does, on this thread. An answer comes a moment later, as it does from another one. */
class Here extends EventTarget {
  private readonly rig = loadRig(wasm)
  async postMessage(call: Call) {
    waiting += 1
    const rig = await this.rig
    await tick()
    let data: Reply
    try {
      data = { id: call.id, ...('open' in call ? rig.open(call.open) : rig.ask(call.question)) }
    } catch (e) {
      data = { id: call.id, error: String(e) }
    }
    waiting -= 1
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
  terminate() {}
}

/** Until nothing is asked any more. */
async function settle(): Promise<void> {
  await tick()
  return waiting > 0 ? settle() : undefined
}

afterEach(() => void vi.unstubAllGlobals())

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** `toEqual` takes far longer for a whole curve. */
const isCurve = (a: Float32Array | undefined, b: Float32Array) => a?.length === b.length && b.every((x, i) => x === a[i])

/**
 * The door. Everything under it goes by what is typed, what is heard and what core answers, all in `Settings`. A rack that keeps
 * or sends something else is turned into those here, and nothing below has to change.
 */
async function openDoor() {
  installAudio(60)
  vi.stubGlobal('Worker', Here)
  // Then a knob that turns by itself is there at once.
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const brain = createBrain()
  const core = {
    open: brain.open,
    recipe: async () => toSettings(await brain.recipe(FIVE)),
    solve: async (s: Settings, block: Block) => toSettings([...fromSettings(s).filter((b) => b.unit !== block), await brain.solve(fromSettings(s), ID[block])]),
    play: (s: Settings, whole?: boolean) => brain.play(fromSettings(s), whole),
    impulse: brain.impulse,
  }
  const rig = await fakeSong(core)
  await core.open(rig)
  const heard: Settings[] = []
  let gain: Float32Array | undefined
  let sides: Impulse | undefined
  const racks = createRacks(async () => rig, { set: (chain) => heard.push(toSettings(chain)), curve: (g) => void (gain = g), room: (x) => void (sides = x) })
  const now = () => heard.at(-1) ?? NOTHING

  /** Once core has answered everything: the compressor, the volume moves and the reverb are heard through what it made of them. */
  async function settled(line: string) {
    await settle()
    const { value } = racks.opened
    expect([value.kind, value.kind === 'ready' && value.rack.error.value], line).toEqual(['ready', null])
    expect(isCurve(gain, (await core.play(now(), true)).gain), `the gain curve after ${line}`).toBe(true)
    const { room } = now()
    if (room) expect((await core.impulse(room)).every((side, i) => isCurve(sides?.[i], side)), `the sound of the reverb after ${line}`).toBe(true)
  }

  /** Opens the song, or only opens it anew when its parts have changed. Then lines can be typed. */
  async function open(how: 'load' | 'again') {
    const before = racks.opened.value
    racks[how](song('A'))
    await vi.waitUntil(() => racks.opened.value !== before && racks.opened.value.kind !== 'opening', { interval: 5, timeout: 5000 })
    await settled(how)
    const { type } = page(undefined, undefined, undefined, racks.opened.value)
    /** Everything new that is heard on the way, once a line is typed. */
    return async (text: string) => {
      const from = heard.length
      expect(type(text), text).not.toMatch(/^!/)
      await settled(text)
      return heard.slice(from).filter((s, i) => !same(s, heard[from + i - 1]))
    }
  }
  return { core, open, now }
}

type Core = Awaited<ReturnType<typeof openDoor>>['core']
const BLOCKS = ['eq', 'comp', 'room', 'delay', 'level'] as const
type Block = (typeof BLOCKS)[number]
const NOTHING: Settings = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }
/** `s` with one block as `from` has it. The volume moves are the fader's. */
const withBlock = (s: Settings, block: Block, from: Settings): Settings => ({ ...s, ...(block === 'level' ? { level: from.level, moves: from.moves } : { [block]: from[block] }) })

/** What core makes of the song. It has to ask something of every block, or a step below holds nothing. */
async function needed(core: Core) {
  const recipe = await core.recipe()
  const { comp, room, delay, moves } = recipe
  const { report } = await core.play(recipe)
  expect([recipe.eq.length > 0, recipe.level > 0, moves.length, report.odd?.map(({ part, key }) => `${part} ${key}`)], 'the song needs every block and one volume move, and is off in one part').toEqual([true, true, 1, ['Verse tone']])
  if (!comp || !room || !delay) throw new Error('the song needs every block')
  return { recipe, comp, room, delay, moves }
}

it('what is heard after each step is what core says, with the others around it', async () => {
  const { core, open, now } = await openDoor()
  const { recipe, comp, room, delay, moves } = await needed(core)
  const answer = async (block: Block, around: Settings) => core.solve(withBlock(around, block, NOTHING), block)

  let does = await open('load')
  expect(now(), 'your vocal as it is').toEqual(NOTHING)
  /** What was heard after each step, for the way back. */
  const after = [NOTHING]
  /** Types a line, and holds all that is heard on the way. */
  async function step(line: string, ...hears: Settings[]) {
    expect(await does(line), line).toEqual(hears)
    after.push(...hears.slice(-1))
  }
  /** The same for one that changes nothing you hear, but can be undone. */
  async function quiet(line: string) {
    await step(line)
    after.push(now())
  }

  // By hand before any match. The knobs you leave alone are where meek would have them.
  const mine = { ...NOTHING, comp: { ...comp, threshold: comp.threshold - 14 } }
  await step(`comp threshold ${mine.comp.threshold}`, mine)
  // To the others, a block that nobody has touched counts as set right, also while it is off: the echo that is still to come fills the rests too.
  await quiet('bypass echo')
  const wet = await answer('room', { ...recipe, comp: mine.comp })
  expect(wet.room, 'which makes a difference here').not.toEqual((await answer('room', mine)).room)
  const verb = withBlock(mine, 'room', wet)
  await step('match verb', verb)
  // Only the fader goes by what you hear now.
  const louder = withBlock(verb, 'level', await answer('level', verb))
  await step('match fader', louder)
  await step('reset', NOTHING)
  // The start has its own volume moves, whatever a match has made of them since.
  expect(louder.moves, 'which makes a difference here').not.toEqual(moves)
  await step('fader moves on', { ...NOTHING, moves })
  await step('reset', NOTHING)
  // Those knobs follow what you have turned: a reverb beside a softer echo is a shorter one.
  const soft = { ...NOTHING, delay: { ...delay, level: -20 } }
  await step('echo send -20', soft)
  await step('verb')
  const short = { ...room, ...(await answer('room', { ...recipe, delay: soft.delay })).room }
  expect(short.decay, 'which makes a difference here').toBeLessThan(room.decay)
  await step('verb send -20', { ...soft, room: { ...short, send: -20 } })
  await step('reset', NOTHING)

  // From the start, a match sets one block after another, and ends at core's recipe.
  await step('match', ...BLOCKS.map((_, i) => BLOCKS.slice(0, i + 1).reduce((s, block) => withBlock(s, block, recipe), NOTHING)))
  // The Verse is still dull, and nothing is set for that.
  await step('match')

  // A hand on one knob moves nothing else, also with the fader open: its moves would be others now.
  await step('comp ratio 10', { ...recipe, comp: { ...comp, ratio: 10 } })
  await step('fader')
  const deep = { ...recipe, comp: { threshold: comp.threshold - 3, ratio: 10 } }
  await step(`comp threshold ${deep.comp.threshold}`, deep)
  // One block again goes by where the others are now, and leaves them there.
  const loud = withBlock(deep, 'level', await answer('level', deep))
  expect([loud.level === deep.level, loud.moves.length, same(loud.moves, moves)], 'which makes a difference here').toEqual([false, 1, false])
  await step('match fader', loud)

  // Without its echo, each block of a match is set as if there were none.
  let last: Settings = { ...loud, delay: null }
  await step('bypass echo', last)
  const steps = await does('match')
  const set: Block[] = []
  for (const next of steps) {
    const changed = BLOCKS.filter((block) => !same(withBlock(last, block, next), last))
    set.push(...changed)
    for (const block of changed) expect(next, `match sets ${block}`).toEqual(withBlock(last, block, await answer(block, last)))
    last = next
  }
  expect([set, steps.length], 'one block at a time, and the fader comes last').toEqual([['comp', 'room', 'level'], 3])
  after.push(last)
  await step('match')
  // Its knobs can be turned while it is off, and it comes back like that.
  await quiet('echo send -20')
  const back = { ...last, delay: soft.delay }
  await step('bypass echo', back)
  // Volume moves that are off still follow the rest.
  await step('fader moves off', { ...back, moves: [] })
  const even = { ...back, comp: { ...comp, ...back.comp, ratio: 10 }, moves: [] }
  await step('comp ratio 10', even)
  const rides = { ...even, moves: (await answer('level', even)).moves }
  expect(rides.moves, 'which makes a difference here').not.toEqual(back.moves)
  await step('fader moves on', rides)
  // The volume moves are the fader's, so they go with it.
  const flat = { ...rides, level: 0, moves: [] }
  await step('bypass fader', flat)

  // All the way back, and on again.
  for (const [line, way] of [['undo', after.slice(0, -1).toReversed()], ['redo', after.slice(1)]] as const) {
    for (const [i, there] of way.entries()) {
      await does(line)
      expect(now(), `${line} number ${i + 1}`).toEqual(there)
    }
  }

  // Opened anew for other parts, the song sounds as it did, and has its way back. Another time it starts over.
  does = await open('again')
  expect(now()).toEqual(flat)
  await step('bypass fader', rides)
  await step('undo', flat)
  await step('undo', rides)
  does = await open('load')
  expect(now()).toEqual(NOTHING)
  await expect(does('undo'), 'with nothing to undo').rejects.toThrow('nothing was changed yet')
}, 20_000)
