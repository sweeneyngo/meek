import type { Ref } from 'vue'
import { type Adding, addingCommands } from './adding'
import { BLOCKS, cameOf, changesFrom, isNew, settingsOf, wentTo, whyNot } from './blocks'
import { UNITS } from './desk'
import { type DawPage, dawCommands } from './daw-page'
import { clock, readTime } from './format'
import { type Choice, type Command, OFF, listed } from './line'
import { DOTS, type keptLook } from './parts/kept'
import type { DITHERS } from './parts/screen'
import { THEMES } from './parts/themes'
import { PAIRS } from './parts/typefaces'
import { type Rack, type Setup, isSame } from './rack'
import type { Opened } from './racks'
import type { createSession } from './session'
import type { Sound } from './sound'
import type { SongPart } from './timeline'
import type { Unit } from './types'

type Page = Pick<ReturnType<typeof createSession>, 'songs' | 'selected' | 'view'> & Pick<Parameters<typeof addingCommands>[0], 'adding'> & { daw: DawPage } & {
  /** Whether a pane for adding lies over the blocks. */
  adding: { shown: Readonly<Ref<Adding | null>> }
  sound: Sound
  look: ReturnType<typeof keptLook>
  parts: Ref<readonly SongPart[]>
  /** The rack of the open song. */
  opened: Ref<Opened>
  /** Goes to another song, and to the page of today. */
  goTo: (song: string) => void
  leave: () => void
}

type FromList = Omit<Command, 'run' | 'alone'> & { choices: () => readonly Choice[] }

/** A command that only takes what is on its list. */
const picks = (command: FromList, set: (name: string) => void): Command => ({
  ...command,
  run(name) {
    const names = command.choices().map((one) => one.name)
    if (!names.includes(name)) return listed(names)
    set(name)
  },
})
const choices = (abouts: Record<string, string>) => Object.entries(abouts).map(([name, about]) => ({ name, about }))

const EARS = choices({ original: 'the original song', you: 'your vocal on the off-vocal' })
const MUSIC = choices({ on: 'a voice in the music', off: 'a voice alone' })
const WEAVES = choices({ bayer: 'an even weave', dots: 'round dots, like print', lines: 'stripes', noise: 'grain' } satisfies Record<keyof typeof DITHERS, string>)
const SIZES = ['fine', 'as drawn', 'coarse', 'very coarse']

/** What to do first while no song is open. When the list of songs never came, none was asked for either. */
function first({ songs, selected, view }: Pick<Page, 'songs' | 'selected' | 'view'>): string {
  if (view.value.kind === 'loading') return 'wait for the song to load'
  if (songs.value.length > 0) return 'open another song, or add one with new song'
  return view.value.kind === 'failed' && selected.value === null ? 'reload this page' : 'add a song with new song'
}

function playing(page: Page): Command[] {
  const { view, sound, parts } = page
  const needs = () => (view.value.kind === 'song' ? undefined : first(page))
  const length = () => (view.value.kind === 'song' ? view.value.song.duration : 0)

  /** `0:25` is a place in the song. `+5` and `-5` go from where it is now. */
  function placeOf(value: string): number | null {
    const [, sign, rest = ''] = /^([-−+]?) ?(.*)$/.exec(value) ?? []
    const t = readTime(rest)
    if (t === null) return null
    if (sign === '') return t <= length() ? t : null
    return sound.time.value + (sign === '+' ? t : -t)
  }

  return [
    {
      verb: 'play',
      about: 'play the song',
      needs,
      run: () => (sound.playing.value ? undefined : void sound.play()),
      keys: [{ key: ' ', name: 'space', text: 'play', isOn: () => !sound.playing.value }],
    },
    {
      verb: 'stop',
      about: 'stop it',
      needs,
      run: () => sound.pause(),
      keys: [{ key: ' ', name: 'space', text: 'stop', isOn: () => sound.playing.value }],
    },
    {
      verb: 'go',
      takes: '<time>',
      about: 'a time such as 0:25, or +5 and -5',
      needs,
      run(value) {
        const to = placeOf(value)
        if (to === null) return `0:00 to ${clock(Math.floor(length()))}, or +5 and -5`
        sound.seek(to)
      },
      keys: [
        { key: 'ArrowLeft', name: '←', text: '5 s back', value: () => '-5' },
        { key: 'ArrowRight', name: '→', text: '5 s on', value: () => '+5' },
      ],
    },
    picks(
      {
        verb: 'repeat',
        takes: '<part>',
        about: 'a part over and over, or: repeat off',
        needs,
        choices: () => [{ name: OFF, about: 'let the song go on' }, ...parts.value.map(({ name, from, to }) => ({ name, about: `${clock(from * length())} to ${clock(to * length())}` }))],
        now: () => parts.value.find(({ from }) => from * length() === sound.loop.value?.[0])?.name ?? OFF,
      },
      (name) => {
        const part = parts.value.find((one) => one.name === name)
        sound.repeat(part ? [part.from * length(), part.to * length()] : null)
      },
    ),
  ]
}

const hearing = ({ view, sound, songs, selected, goTo }: Page): Command[] => [
  picks(
    {
      verb: 'hear',
      takes: '<what>',
      about: 'original or you',
      choices: () => EARS,
      now: () => sound.ear.value,
      keys: [{ key: 'a', name: 'a', text: 'original / you', value: () => (sound.ear.value === 'you' ? 'original' : 'you') }],
    },
    (name) => sound.hear(name === 'you' ? 'you' : 'original'),
  ),
  picks(
    {
      verb: 'music',
      takes: '<on>',
      about: 'the music on or off, to hear a voice alone',
      choices: () => MUSIC,
      now: () => (sound.alone.value ? 'off' : 'on'),
      keys: [{ key: 'v', name: 'v', text: 'voice only', value: () => (sound.alone.value ? 'on' : 'off') }],
    },
    (name) => sound.solo(name === 'off'),
  ),
  picks(
    {
      verb: 'song',
      takes: '<name>',
      about: 'open another song',
      needs: () => (songs.value.length > 0 ? undefined : first({ songs, selected, view })),
      choices: () => songs.value.map(({ name, damaged }) => ({ name, about: damaged ? 'damaged' : '' })),
      now: () => selected.value ?? undefined,
    },
    goTo,
  ),
]

/** What to do first while there are no blocks. */
function firstForBlocks(page: Page): string | undefined {
  const { view, opened } = page
  if (view.value.kind !== 'song') return first(page)
  if (opened.value.kind === 'ready') return undefined
  if (opened.value.kind === 'opening') return 'wait until meek has listened to your vocal'
  return `drop your vocal${view.value.song.check ? ' once more' : ''}, or type vocal`
}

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

  function set(value: string): ReturnType<Command['run']> {
    const [now, typed, all] = [ready(), readSetting(value), settings()]
    if (!now) return undefined
    const setting = all.find((one) => one.name === typed.name) ?? all.find((one) => one.name.startsWith(typed.name))
    if (!setting) return listed(all.map((one) => one.name))
    const { desk, turn, matching } = now.rack
    const next = setting.read(typed.text, desk.value)
    if (!next) return `${setting.name} ${setting.range}`
    // A hand on a knob ends a match, also where it changes nothing.
    if (matching.value || isNew(setting, desk.value, next)) turn(next, unit)
    return { done: `${name}  ${setting.name} ${wentTo(setting, now.undo.start().desk, next, typed.text)}` }
  }

  return {
    verb: name,
    takes: '<setting>',
    alone: 'open it',
    about: `set it, such as ${{ eq: 'eq 1 3.2k +2', comp: 'comp ratio 3', room: 'verb decay 1.8', delay: 'echo time 370', level: 'fader level -2' }[unit]}`,
    isStep: (value) => value !== '',
    needs() {
      const units = ready()?.rack.units ?? UNITS
      return firstForBlocks(page) ?? (units.includes(unit) ? undefined : listed(units.map((one) => BLOCKS[one].name)))
    },
    choices: () => settings().map((one) => ({ name: one.name, takes: one.takes, about: one.range })),
    run(value) {
      if (value !== '') return set(value)
      ready()?.rack.show(unit)
    },
    keys: [
      { key: '[', name: '[', text: 'block before', isOn: () => isNext(-1) },
      { key: ']', name: ']', text: 'block after', isOn: () => isNext(1) },
    ],
  }
}

/** One step back or on again, and what that has changed. */
function wayBack(page: Page, { verb, about, key, nothing }: { verb: 'undo' | 'redo'; about: string; key: string; nothing: string }): Command {
  return {
    verb,
    about,
    needs: () => firstForBlocks(page),
    run() {
      if (page.opened.value.kind !== 'ready') return undefined
      const { rack, undo } = page.opened.value
      const before = rack.now()
      if (verb === 'undo' && rack.matching.value && isSame(undo.start(), before)) {
        // The match is the last step, and no knob has moved yet.
        rack.stop()
        return { done: 'undo  match stopped' }
      }
      if (!undo[verb]()) return nothing
      return { done: [verb, listed(changesFrom(before, rack.now()))].filter(Boolean).join('  ') }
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

function mixing(page: Page): Command[] {
  const rack = () => (page.opened.value.kind === 'ready' ? page.opened.value.rack : null)
  const units = () => rack()?.units ?? []
  return [
    match(page),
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
    wayBack(page, { verb: 'undo', about: 'one step back', key: 'u', nothing: 'nothing was changed yet' }),
    wayBack(page, { verb: 'redo', about: 'one step on again', key: 'r', nothing: 'nothing was undone just now' }),
  ]
}

function looks({ tried, ...kept }: Page['look']): Command[] {
  /** One of these is on the screen while you pass it, and kept once you take it. */
  const worn = (what: keyof typeof kept, command: FromList) =>
    picks(
      {
        ...command,
        now: () => kept[what].value,
        try(name) {
          tried.value = { [what]: name }
          return () => (tried.value = {})
        },
      },
      (name) => (kept[what].value = name),
    )
  return [
    worn('theme', { verb: 'theme', takes: '<name>', about: 'colors', choices: () => THEMES.map(({ name, mood }) => ({ name, about: mood })), keys: [{ key: 't', name: 't', text: 'theme' }] }),
    worn('faces', { verb: 'font', takes: '<name>', about: 'a pair of faces, for titles and for text', choices: () => PAIRS.map(({ name, mood }) => ({ name, about: mood })), keys: [{ key: 'f', name: 'f', text: 'font' }] }),
    worn('dither', { verb: 'dither', takes: '<name>', about: 'what the pictures are woven from', choices: () => WEAVES }),
    worn('dots', { verb: 'dots', takes: '<2-5>', about: 'how big the dots are', choices: () => DOTS.map((name, i) => ({ name, about: SIZES[i] ?? '' })) }),
  ]
}

/** Everything you can do on the page. A new screen adds what it can do here, and nowhere else. */
export const commandsOf = (page: Page): Command[] => [
  ...playing(page), ...hearing(page),
  ...mixing(page), ...dawCommands(page.daw, () => firstForBlocks(page)),
  ...looks(page.look), ...addingCommands(page),
  { verb: 'today', about: 'today’s page, to add a song or turn a knob', run: page.leave },
]
