import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { createBrain } from './brain'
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
    const { value, floats } = 'open' in call ? rig.open(call.open) : rig.ask(call.question)
    waiting -= 1
    this.dispatchEvent(new MessageEvent('message', { data: { id: call.id, value, floats } satisfies Reply }))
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

/**
 * The door. Everything under it goes by what is typed, what is heard and what core answers, all in `Settings`. A rack that keeps
 * or sends something else is turned into those here, and nothing below has to change.
 */
async function openDoor() {
  installAudio(60)
  vi.stubGlobal('Worker', Here)
  // Then a knob that turns by itself is there at once.
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const core = createBrain()
  const rig = await fakeSong(core)
  await core.open(rig)
  const heard: Settings[] = []
  const nothing = () => undefined
  const racks = createRacks(async () => rig, { set: (s) => heard.push(s), curve: nothing, room: nothing })
  const now = () => heard.at(-1)

  /** Opens the song, or only opens it anew when its parts have changed. Then lines can be typed. */
  async function open(how: 'load' | 'again') {
    const before = racks.opened.value
    racks[how](song('A'))
    await vi.waitUntil(() => racks.opened.value !== before && racks.opened.value.kind === 'ready', { interval: 5, timeout: 5000 })
    await settle()
    const { type } = page(undefined, undefined, undefined, racks.opened.value)
    /** Everything new that is heard on the way, once a line is typed. */
    return async (text: string) => {
      const from = heard.length
      expect(type(text), text).not.toMatch(/^!/)
      await settle()
      return heard.slice(from).filter((s, i) => !same(s, heard[from + i - 1]))
    }
  }
  return { core, open, now }
}

const BLOCKS = ['eq', 'comp', 'room', 'delay', 'level'] as const
type Block = (typeof BLOCKS)[number]
const NOTHING: Settings = { eq: [], comp: null, room: null, delay: null, level: 0, moves: [] }
/** `s` with one block as `from` has it. The volume moves are the fader's. */
const withBlock = (s: Settings, block: Block, from: Settings): Settings => ({ ...s, ...(block === 'level' ? { level: from.level, moves: from.moves } : { [block]: from[block] }) })

it('what is heard after each step is what core says, with the others around it', async () => {
  const { core, open, now } = await openDoor()
  const recipe = await core.recipe()
  const { comp, delay, moves } = recipe
  const { report } = await core.play(recipe)
  expect([BLOCKS.filter((block) => same(withBlock(recipe, block, NOTHING), recipe)), moves.length, report.odd?.map(({ part, key }) => `${part} ${key}`)], 'the song needs every block and one volume move, and is off in one part').toEqual([[], 1, ['Verse tone']])
  if (!comp) throw new Error('no compressor')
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

  // By hand before any match. The knobs you leave alone are where meek would have them.
  const mine = { ...NOTHING, comp: { ...comp, threshold: comp.threshold - 14 } }
  await step(`comp threshold ${mine.comp.threshold}`, mine)
  // To the others, a block that nobody has touched counts as set right: the echo that is still to come fills the rests too.
  const wet = await answer('room', { ...recipe, comp: mine.comp })
  expect(wet.room, 'which makes a difference here').not.toEqual((await answer('room', mine)).room)
  const verb = withBlock(mine, 'room', wet)
  await step('match verb', verb)
  // Only the fader goes by what you hear now.
  await step('match fader', withBlock(verb, 'level', await answer('level', verb)))
  await step('reset', NOTHING)

  // From the start, a match sets one block after another, and ends at core's recipe.
  await step('match', ...BLOCKS.map((_, i) => BLOCKS.slice(0, i + 1).reduce((s, block) => withBlock(s, block, recipe), NOTHING)))
  // The Verse is still dull, and nothing is set for that.
  await step('match')

  // A hand on one knob moves nothing else, also with the fader open: its moves would be others now.
  await step('comp ratio 10', { ...recipe, comp: { ...comp, ratio: 10 } })
  await step('fader')
  const deep = { ...recipe, comp: { ...comp, threshold: comp.threshold - 10, ratio: 10 } }
  await step(`comp threshold ${deep.comp.threshold}`, deep)
  // One block again goes by where the others are now, and leaves them there.
  const loud = withBlock(deep, 'level', await answer('level', deep))
  expect(loud.level - deep.level, 'which makes a difference here').toBeGreaterThan(1)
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
  expect([set.includes('comp'), set.includes('delay'), set.at(-1), set.length], 'one block at a time, and the fader comes last').toEqual([true, false, 'level', steps.length])
  after.push(last)
  await step('match')
  await step('bypass echo', { ...last, delay })
  await step('fader moves off', { ...last, delay, moves: [] })
  await step('fader moves on', { ...last, delay })

  // All the way back, and on again.
  for (const before of after.slice(0, -1).toReversed()) expect((await does('undo')).at(-1), 'undo').toEqual(before)
  for (const next of after.slice(1)) expect((await does('redo')).at(-1), 'redo').toEqual(next)

  // Opened anew for other parts, the song sounds as it did, and has its way back. Another time it starts over.
  does = await open('again')
  expect(now()).toEqual(after.at(-1))
  await step('undo', { ...last, delay, moves: [] })
  does = await open('load')
  expect(now()).toEqual(NOTHING)
  await expect(does('undo'), 'with nothing to undo').rejects.toThrow('nothing was changed yet')
}, 20_000)
