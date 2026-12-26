import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BLOCKS } from './blocks'
import { UNITS } from './desk'
import { installAudio } from './fake-audio'
import { harness } from './fake-brain'
import { page } from './fake-page'
import { openBlock } from './open'
import { openOnPage } from './open-page'
import type { BandWhat } from './parts/Band.vue'
import { drawnBlock, drawnRack, onRack } from './parts/drawnRack'
import type { EditorBand } from './parts/Editor.vue'
import type { PlotMark } from './parts/Plot.vue'
import { across } from './pictures'
import { isSame } from './rack'
import type { Band, Unit } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())

const bands = (block: ReturnType<typeof drawnBlock>) => block.value.bands?.map(({ freq, q, gain }) => [freq.text, q?.text ?? '-', gain?.text ?? '-'].join(', '))
const rounded = (eq: readonly Band[]) => eq.map(({ kind, freq, bw, gain }) => [kind, freq.toFixed(6), bw.toFixed(6), gain])

function opened(unit: Unit) {
  const rack = drawnRack()
  return { rack, block: openBlock(rack, () => unit, { time: () => 9, seek: () => undefined }, onRack(rack, () => unit)) }
}

/** The open block on the page, with the real commands, line and way back. */
async function onPage() {
  const rack = await harness().rack()
  const undo = createUndo({ now: rack.now, go: rack.go, isSame })
  const here = page(undefined, undefined, undefined, { kind: 'ready', rack, undo })
  const { block, hold: held } = openOnPage({ rack, undo }, here.line, { time: () => 9, seek: () => undefined, isCovered: () => here.adding.shown.value !== null })
  return { ...here, rack, held, block: () => block.value }
}
type OnPage = Awaited<ReturnType<typeof onPage>>

/** Something to turn in the open block, by the blocks it is in. */
function turnsOf({ block }: OnPage): (() => void)[] {
  const knobs = (block().knobs ?? []).map((_, i) => () => {
    const knob = block().knobs?.[i]
    knob?.['onUpdate:modelValue'](knob.modelValue > 0.5 ? 0.2 : 0.8)
  })
  const styles = block().styles
  const moves = styles ? [() => styles['onUpdate:modelValue'](styles.modelValue === 'on' ? 'off' : 'on')] : []
  if (!block().bands) return [...knobs, ...moves]
  const number = (what: 'freq' | 'q' | 'gain', by: number) => () => {
    block().bands?.[0]?.onGrab(what)
    block().bands?.[0]?.onTurn(what, by)
  }
  return [
    () => block().bands?.[0]?.['onUpdate:modelValue']('bell'),
    number('freq', -0.2),
    number('q', 0.2),
    number('gain', 0.2),
    () => block().bands?.[0]?.['onUpdate:modelValue']('low shelf'),
    () => block().bands?.[0]?.['onUpdate:modelValue']('low cut'),
    number('freq', -0.1),
    () => block().adds?.find(({ name }) => name === '+ high cut')?.onPick(),
    () => block().bands?.[1]?.onDrop?.(),
  ]
}

/** Turns it, takes that back, and types what the line said. Then it has to stand where it stood. */
function undoAndType({ line, type, rack }: OnPage, turn: () => void) {
  const before = rack.now().chain
  turn()
  const [said, after] = [line.said.value.text, rack.now().chain]
  expect(after, said).not.toEqual(before)
  type('undo')
  expect(rack.now().chain, said).toEqual(before)
  expect(type(said), said).not.toMatch(/^!/)
  expect(rack.now().chain, said).toEqual(after)
}

/** Presses the number of a knob or of a band, and enters the line as it stands. */
function pressNumbers({ line, rack, block }: OnPage) {
  const presses = [
    ...(block().knobs ?? []).map((knob) => () => knob.onType?.()),
    ...(block().bands ?? []).flatMap(({ onType, ...band }) => (['freq', 'q', 'gain'] as const).filter((what) => band[what]).map((what) => () => onType?.(what))),
  ]
  for (const press of presses) {
    const before = rack.now().chain
    press()
    const [typed, [from, to] = [0, 0]] = [line.typed.value ?? '', line.picked.value ?? undefined]
    expect(typed.slice(from, to), typed).toMatch(/^([+-]?[\d.]+( k?Hz)?|off)$/)
    line.press({ key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 })
    expect([line.said.value.isWrong, rack.now().chain], typed).toEqual([false, before])
  }
}

const targetOf = (card: EditorBand | undefined, what: BandWhat | 'kind') => (what === 'kind' ? card?.kindTarget : card?.[what]?.target)

/** Presses every target of an EQ's cards, each band's kind first, and its q before its frequency and its gain. */
function takeBands(block: ReturnType<typeof drawnBlock>) {
  for (const i of [0, 1, 2, 3]) {
    for (const what of ['kind', 'q', 'freq', 'gain'] as const) {
      const card = block.value.bands?.[i]
      if (targetOf(card, what)) card?.onTake(what)
    }
  }
}

const placeOf = (marks: readonly PlotMark[] | undefined, label: string) => marks?.find((mark) => mark.label === label)?.at ?? Number.NaN
const reads = (block: ReturnType<typeof drawnBlock>, label: string) => block.value.knobs?.find((knob) => knob.label === label)?.text

function hold(block: ReturnType<typeof drawnBlock>, name: string, dx: number, dy: number) {
  block.value.plot.onGrab?.(name)
  block.value.plot.onMove?.(name, dx, dy)
}

/** Takes hold of a flag and leaves it at `to`, across or up whichever way it goes. */
function dropFlag(block: ReturnType<typeof drawnBlock>, name: string, to: number) {
  const { levels = [], times = [] } = block.value.plot
  const isLevel = levels.some((flag) => flag.name === name)
  const by = to - Number([...levels, ...times].find((flag) => flag.name === name)?.at)
  hold(block, name, isLevel ? 0 : by, isLevel ? by : 0)
  block.value.plot.onEnd?.()
}

/** The longest decay, and then a drag of its flag: where it stands, and whether the picture kept still. */
function longest(reverb: ReturnType<typeof drawnBlock>) {
  reverb.value.knobs?.[0]?.['onUpdate:modelValue'](1)
  const [at, axis] = [Number(reverb.value.plot.times?.[0]?.at), reverb.value.plot.axis]
  hold(reverb, 'decay', -0.6, 0)
  return { isInside: at < 0.9, isStill: JSON.stringify(reverb.value.plot.axis) === JSON.stringify(axis) }
}

describe('an open block', () => {
  it('turns nothing on the page that can’t be undone and typed again', async () => {
    const here = await onPage()
    for (const unit of UNITS) {
      here.type(BLOCKS[unit].name)
      for (const turn of turnsOf(here)) undoAndType(here, turn)
      pressNumbers(here)
    }
  })

  it('takes a drag as one step, and as none when the phone takes the finger away', async () => {
    const { type, line, rack, held, block } = await onPage()
    type('comp')
    const finger = { isPrimary: true }
    const drag = (...to: number[]) => {
      held.heard.onPointerdownCapture(finger)
      for (const at of to) block().knobs?.[1]?.['onUpdate:modelValue'](at)
    }
    const first = rack.now()
    drag(0.8, 0.9)
    held.lost(finger)
    expect([rack.now(), line.said.value.text], 'not touched').toEqual([first, 'comp'])
    drag(0.2, 0.4, 0.6)
    held.up(finger)
    type('undo')
    expect([rack.now().chain, type('undo')]).toEqual([first.chain, '! undo: nothing was changed yet'])
    block().info.actions?.[0]?.onPick()
    expect(line.said.value.text).toBe('match comp')
  })

  it('takes a held key and a turn of a wheel as one step each, and two presses as two', async () => {
    const { type, rack, held, block } = await onPage()
    type('comp')
    const turn = (at: number) => block().knobs?.[1]?.['onUpdate:modelValue'](at)
    const key = (at: number, repeat = false) => {
      held.heard.onKeydownCapture({ repeat })
      turn(at)
    }
    const first = rack.now().chain
    // Held down, then pressed twice, then a wheel twice in a row and once much later.
    for (const [i, at] of [0.8, 0.85, 0.9].entries()) key(at, i > 0)
    held.heard.onKeyupCapture()
    for (const at of [0.7, 0.6]) {
      key(at)
      held.heard.onKeyupCapture()
    }
    for (const [at, timeStamp] of [[0.5, 1000], [0.4, 1100], [0.3, 2000]] as const) {
      held.heard.onWheelCapture({ timeStamp })
      turn(at)
    }
    let steps = 0
    while (!type('undo').startsWith('!')) steps += 1
    expect([steps, rack.now().chain]).toEqual([5, first])
  })

  it('turns nothing behind an open pane, where [ and ] show no other block either', async () => {
    const { type, rack, block, adding, line } = await onPage()
    type('comp')
    const first = rack.now().chain
    adding.shown.value = 'vocal'
    block().knobs?.[1]?.['onUpdate:modelValue'](0.9)
    expect([rack.now().chain, line.keys.value.filter(({ key }) => key === '[' || key === ']')]).toEqual([first, []])
  })

  it('ends up exactly where meek would, when every target is taken in turn', () => {
    for (const unit of ['comp', 'room', 'delay', 'level'] as const) {
      const { rack, block } = opened(unit)
      block.value.knobs?.forEach((_, i) => block.value.knobs?.[i]?.onTake())
      expect(rack.desk.value[unit]).toEqual(rack.marks.value[unit])
    }
    const { rack, block } = opened('eq')
    rack.marks.value = { ...rack.marks.value, eq: [...rack.marks.value.eq, { kind: 'high cut', freq: 3170, gain: 0, bw: 1 }] }
    // A third band where that cut would take most of the voice away, and a fourth, which meek would leave flat.
    for (const freq of [250, 100]) block.value.plot.onAdd?.(across(freq, 1), 0.9)
    takeBands(block)
    expect(rounded(rack.desk.value.eq.slice(0, 3))).toEqual(rounded(rack.marks.value.eq))
    expect(bands(block)?.[3]).toBe('100 Hz, 1.41, 0.0 dB')
  })

  it('sends a cut to where meek has the same cut, and nowhere else', () => {
    const { rack, block } = opened('eq')
    const targets = () => [block.value.bands?.[0]?.kindTarget, block.value.bands?.[0]?.freq.target, block.value.dials?.[0]?.targetText]
    block.value.bands?.[0]?.['onUpdate:modelValue']('low cut')
    expect(targets(), 'up where meek has a bell, it would leave no voice').toEqual(['bell', undefined, undefined])
    rack.marks.value = { ...rack.marks.value, eq: [{ kind: 'low cut', freq: 450, gain: 0, bw: 1 }] }
    expect(targets()).toEqual([undefined, '450 Hz', '450 Hz'])
    block.value.adds?.find(({ name }) => name === '+ high cut')?.onPick()
    expect(bands(block)?.at(-1), 'a new high cut starts where it takes least').toBe('18.0 kHz, -, -')
  })

  it('reads on its knob what a flag or a square is dropped on, by the picture’s own numbers', () => {
    const comp = drawnBlock('comp')
    dropFlag(comp, 'threshold', placeOf(comp.value.plot.scale, '-24 dB'))
    expect(reads(comp, 'threshold')).toBe('-24.0 dB')

    const reverb = drawnBlock('room')
    dropFlag(reverb, 'send', placeOf(reverb.value.plot.scale, '-24 dB'))
    dropFlag(reverb, 'decay', placeOf(reverb.value.plot.axis, '1.5 s'))
    expect([reads(reverb, 'send'), reads(reverb, 'decay')]).toEqual(['-24.0 dB', '1.50 s'])
    expect(longest(reverb)).toEqual({ isInside: true, isStill: true })

    const delay = drawnBlock('delay')
    dropFlag(delay, 'echo', placeOf(delay.value.plot.scale, '-24 dB'))
    dropFlag(delay, 'ms', placeOf(delay.value.plot.axis, '1 s'))
    expect([reads(delay, 'send'), reads(delay, 'time')]).toEqual(['-24.0 dB', '1000 ms'])

    const level = drawnBlock('level')
    dropFlag(level, 'level', 0.75)
    expect(reads(level, 'level')).toBe('+12.0 dB')

    const eq = drawnBlock('eq')
    const { points, axis, scale } = eq.value.plot
    hold(eq, '2', placeOf(axis, '1 kHz') - Number(points?.[1]?.x), placeOf(scale, '+6 dB') - Number(points?.[1]?.y))
    expect(bands(eq)?.[1]).toBe('1.00 kHz, -, +6.0 dB')
  })

  it('adds a band where the picture is double-clicked, as many as are heard, and gives back what a phone takes', () => {
    const block = drawnBlock('eq')
    for (const x of [0.2, 0.5, 0.7]) block.value.plot.onAdd?.(x, 0.7)
    expect(bands(block)).toHaveLength(4)
    expect(block.value.adds).toEqual([])

    const before = bands(block)
    hold(block, '1', 0.2, 0.2)
    expect(bands(block)).not.toEqual(before)
    block.value.plot.onCancel?.()
    expect(bands(block)).toEqual(before)
  })
})
