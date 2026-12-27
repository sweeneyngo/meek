/** The commands for the blocks: open one, set it, match it, switch it off, and the way back. */
import { BLOCKS, type Setting, cameOf, changesFrom, isNew, settingsOf, wentTo, whyNot } from './blocks'
import { blockIn, evenedIn, ID, ownOf, ridden, setIn, turnedOff } from './chain'
import { isForForm, mixNew } from './covering'
import { type Desk, UNITS, deskOf } from './desk'
import { same } from './goal'
import { ALL } from './kinds/all'
import { type Command, listed } from './line'
import { type Page, first, firstForBlocks, picks } from './page'
import { type Rack, type Setup, isSame } from './rack'
import type { Unit } from './types'
import { called } from './verdict'

/** A setting is typed the way it reads. What comes after an arrow is where it goes: `ratio 4.0:1 → 3.0:1`. */
function readSetting(value: string): { name: string; text: string } {
  const [name = '', ...rest] = value.toLowerCase().replaceAll('−', '-').split(' ')
  return { name, text: rest.join(' ').split(/→ ?|-> ?/).at(-1) ?? '' }
}

/** Opens a block, or sets something in it. */
function block(unit: Unit, page: Page): Command {
  const { opened } = page
  const { name } = BLOCKS[unit]
  const ready = () => (opened.value.kind === 'ready' ? opened.value : null)
  const settings = () => {
    const rack = ready()?.rack
    return rack ? settingsOf(unit, rack.desk.value, rack.marks.value) : []
  }
  /** Whether this block is that many further on than the open one. After the last comes the first. */
  function isNext(by: 1 | -1): boolean {
    const rack = page.adding.shown.value ? undefined : ready()?.rack
    return rack !== undefined && rack.units.at((rack.units.indexOf(rack.open.value) + by) % rack.units.length) === unit
  }

  /** A hand on a knob ends a match, also where it changes nothing. */
  function turn(rack: Rack, setting: Setting, next: Desk) {
    const here = blockIn(rack.now().chain, ID[unit])
    const isOut = setting.name === 'send' && setting.show(next) === 'off'
    // A send can be off in the song and on in a part. Turned off once more, it is off there too.
    const isLeft = isOut && turnedOff(here) !== here
    if (rack.matching.value || isLeft || isNew(setting, rack.desk.value, next)) rack.turn(next, unit, isOut)
  }

  function set(value: string): ReturnType<Command['run']> {
    const [now, typed, all] = [ready(), readSetting(value), settings()]
    if (!now) return undefined
    const setting = all.find((one) => one.name === typed.name) ?? all.find((one) => one.name.startsWith(typed.name))
    if (!setting) return listed(all.map((one) => one.name))
    const { desk } = now.rack
    const next = setting.read(typed.text, desk.value)
    if (!next) return `${setting.name} ${setting.range}`
    turn(now.rack, setting, next)
    // Meek had something else in these, and nobody hears that go: the page plays the song's all through.
    const parts = evenedIn(blockIn(now.rack.now().chain, ID[unit])).map(called)
    const also = parts.length > 0 ? `, in ${listed(parts)} too` : ''
    return { done: `${name}  ${setting.name} ${wentTo(setting, deskOf(now.undo.start().chain), next, typed.text)}${also}` }
  }

  return {
    verb: name,
    takes: '<setting>',
    alone: 'open it',
    about: `set it, such as ${ALL[unit].such}`,
    isStep: (value) => value !== '',
    needs() {
      const units = ready()?.rack.units ?? UNITS
      return firstForBlocks(page) ?? (units.includes(unit) ? undefined : listed(units.map((one) => BLOCKS[one].name)))
    },
    choices: () => settings().map((one) => ({ name: one.name, takes: one.takes, about: one.range })),
    run(value) {
      if (value !== '') return set(value)
      ready()?.rack.show(unit)
      page.layouts.goTo('block')
      // What meek says about the finished song leads to a block, which stands behind that.
      if (page.adding.shown.value === 'finished') page.adding.close()
    },
    keys: [
      { key: '[', name: '[', text: 'block before', isOn: () => isNext(-1) },
      { key: ']', name: ']', text: 'block after', isOn: () => isNext(1) },
    ],
  }
}

const NOTHING = 'nothing was changed yet'
/** The match that runs is the last step, and no knob has moved yet. */
function stopped(rack: Rack, verb: string) {
  rack.stop()
  return { done: `${verb}  match stopped` }
}

/** Every block back to how it was before anyone turned anything. It is one step, so undo brings all of it back. */
function reset(page: Page): Command {
  return {
    verb: 'reset',
    about: 'every knob back to the start',
    isStep: () => true,
    needs: () => firstForBlocks(page),
    run() {
      if (page.opened.value.kind !== 'ready') return undefined
      const { rack } = page.opened.value
      const before = rack.now()
      if (isSame(before, rack.start)) {
        if (rack.matching.value) return stopped(rack, 'reset')
        // A knob that you turned away and back reads as before, and its block is still yours until here.
        if (before.yours.size === 0) return NOTHING
      }
      rack.go(rack.start)
      return { done: ['reset', listed(changesFrom(before, rack.start))].filter(Boolean).join('  ') }
    },
  }
}

/** The parts in which one of the two has something else of its own, for a block whose knobs are where they were. */
function partsIn(a: Setup, b: Setup, unit: Unit): string[] {
  if (changesFrom(a, b, [unit]).length > 0) return []
  const [was, is] = [a, b].map(({ chain }) => chain.filter((one) => one.unit === unit).flatMap(ownOf))
  const names = new Set([...(was ?? []), ...(is ?? [])].map(({ part }) => part))
  return [...names].filter((name) => !same(was?.filter(({ part }) => part === name), is?.filter(({ part }) => part === name)))
}

/** What is different from one setup to another. It says so too when a fader only has other volume moves, or a block only has other values in a part. */
export function changed(a: Setup, b: Setup, units: readonly Unit[] = UNITS): string[] {
  const [was, is] = [setIn(a.chain, 'level'), setIn(b.chain, 'level')]
  const isMoved = units.includes('level') && was.riding && is.riding && !same(ridden(was), ridden(is))
  const inParts = units.flatMap((unit) => partsIn(a, b, unit).map((part) => `${BLOCKS[unit].name} in ${called(part)}`))
  return [...changesFrom(a, b, units), ...inParts, ...(isMoved ? [`${BLOCKS.level.name} moves`] : [])]
}

/** One step on the open rack, and what it has changed. Nothing when there was none to take. */
function step(page: Page, verb: 'undo' | 'redo'): { done: string } | undefined {
  if (page.opened.value.kind !== 'ready') return undefined
  const { rack, undo } = page.opened.value
  const before = rack.now()
  if (verb === 'undo' && rack.matching.value && isSame(undo.start(), before)) return stopped(rack, verb)
  if (!undo[verb]()) return undefined
  return { done: [verb, listed(changed(before, rack.now()))].filter(Boolean).join('  ') }
}

/** One step back or on again. Right after a song was deleted, `undo` brings that back first. */
function wayBack(page: Page, { verb, about, key, nothing }: { verb: 'undo' | 'redo'; about: string; key: string; nothing: string }): Command {
  const gone = () => (verb === 'undo' ? page.care.gone.value : null)
  return {
    verb,
    about,
    needs: () => (gone() === null ? firstForBlocks(page) : undefined),
    run() {
      const name = gone()
      if (name !== null) return page.care.restore(name)
      return step(page, verb) ?? nothing
    },
    keys: [{ key, name: key, text: verb }],
  }
}

/** Lets meek set one block after another, or only one. Once more stops it. */
function match(page: Page): Command {
  const { opened } = page
  const rack = () => (opened.value.kind === 'ready' ? opened.value.rack : null)
  const isRunning = () => (rack()?.matching.value ?? null) !== null
  /** Where the match that runs has begun. */
  let before: Setup | undefined

  function start(now: Rack, unit: Unit | undefined, says: string): ReturnType<Command['run']> {
    if (unit && !now.fits(unit)) return whyNot(now, unit)
    const from = now.now()
    before = from
    return { done: now.match(unit).then((isDone) => (isDone ? `${says}  ${cameOf(from, now, { one: unit, isStopped: false })}` : null)) }
  }

  /** Another block that is still turning gets there first, so that the way back leads to all of it. */
  function ahead(value: string) {
    const [now, running] = [rack(), rack()?.matching.value]
    if (running && value !== '' && (!running.only || BLOCKS[running.only].name !== value)) now?.finish()
  }

  function run(now: Rack, value: string): ReturnType<Command['run']> {
    const names = now.units.map((one) => BLOCKS[one].name)
    if (value !== '' && !names.includes(value)) return listed(names)
    const [unit, says] = value === '' ? [undefined, 'match'] : [now.units[names.indexOf(value)], `match ${value}`]
    const running = now.matching.value
    if (!running || !before || (unit ?? running.only) !== running.only) return start(now, unit, says)
    now.stop()
    return { done: `${says}  ${cameOf(before, now, { isStopped: true })}` }
  }

  return {
    verb: 'match',
    takes: '<block>',
    alone: 'fit every block to the original, or stop that',
    about: 'fit just that block',
    isStep: () => true,
    ahead,
    needs: () => firstForBlocks(page),
    choices: () => (rack()?.units ?? []).map((unit) => ({ name: BLOCKS[unit].name, about: rack()?.words.value[unit].word.toLowerCase() ?? '' })),
    run(value) {
      const now = rack()
      return now ? run(now, value) : undefined
    },
    keys: [
      { key: 'm', name: 'm', text: 'match', isOn: () => !isRunning() },
      { key: 'm', name: 'm', text: 'stop', isOn: isRunning },
    ],
  }
}

/** Where all blocks stand, from whatever lies over them. */
const mix = (page: Page): Command => ({
  verb: 'mix',
  about: 'how it is mixed: every block',
  needs() {
    if (isForForm(page)) return page.adding.tray.stands()
    return page.view.value.kind === 'song' ? undefined : first(page)
  },
  run() {
    if (isForForm(page)) return mixNew(page)
    page.layouts.goTo('chain')
    if (page.adding.shown.value) page.adding.close()
    return undefined
  },
})

export function mixing(page: Page): Command[] {
  const rack = () => (page.opened.value.kind === 'ready' ? page.opened.value.rack : null)
  const units = () => rack()?.units ?? []
  return [
    match(page),
    mix(page),
    ...UNITS.map((unit) => block(unit, page)),
    picks(
      {
        verb: 'bypass',
        takes: '<block>',
        about: 'switch it off or on',
        isStep: () => true,
        needs: () => firstForBlocks(page),
        choices: () => units().map((unit) => ({ name: BLOCKS[unit].name, about: rack()?.out.value.has(unit) === true ? 'it is off' : 'it is on' })),
        keys: [{ key: 'b', name: 'b', text: 'bypass', value: () => BLOCKS[rack()?.open.value ?? 'eq'].name }],
      },
      (name) => {
        const unit = units().find((one) => BLOCKS[one].name === name)
        if (unit) rack()?.flip(unit)
      },
    ),
    {
      verb: 'keep',
      takes: '<block>',
      about: 'stop suggesting anything for it until you turn it, and have finish leave it',
      needs: () => firstForBlocks(page),
      choices: () => units().map((unit) => ({ name: BLOCKS[unit].name, about: '' })),
      run(name) {
        const [now, unit] = [rack(), units().find((one) => BLOCKS[one].name === name)]
        if (!now || !unit) return listed(units().map((one) => BLOCKS[one].name))
        if (!now.fits(unit)) return whyNot(now, unit)
        page.review.keep(unit)
      },
    },
    wayBack(page, { verb: 'undo', about: 'one step back', key: 'u', nothing: NOTHING }),
    wayBack(page, { verb: 'redo', about: 'one step on again', key: 'r', nothing: 'nothing was undone just now' }),
    reset(page),
  ]
}
