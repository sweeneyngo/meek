/** The commands for the song: play it, go somewhere in it, and what you hear of it. */
import { clock, readTime } from './format'
import { type Command, OFF, listed } from './line'
import { type Page, choices, first, inForm, picks } from './page'

const EARS = choices({ original: 'the original song', you: 'your vocal on the off-vocal' })
/** There to be set beside a finished song, and as loud as that. */
const BEFORE = choices({ before: 'your take as it came, on the off-vocal' })
const MUSIC = choices({ on: 'a voice in the music', off: 'a voice alone' })

export function playing(page: Page): Command[] {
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
      needs: () => inForm(page) ?? needs(),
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
      isPassing: (value) => /^\d/.test(value),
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

function hear(page: Page): Command {
  const { sound, finishing, songs, selected, view } = page
  /** Also while its file is on the way. If the word came with it, those beside it would move. */
  const isFinished = () => finishing.about.value !== null || (view.value.kind === 'loading' && Boolean(songs.value.find(({ name }) => name === selected.value)?.finished))
  const ears = () => (isFinished() ? [...EARS, ...BEFORE] : EARS)
  return {
    verb: 'hear',
    takes: '<what>',
    about: 'original, you, or before: your take as it came',
    choices: ears,
    now: () => sound.ear.value,
    needs: () => inForm(page),
    run(name) {
      if (name === 'before' && finishing.made.value === null) return isFinished() ? 'wait until your song is here' : 'type finish first. before is what it is held against'
      if (name !== 'original' && name !== 'you' && name !== 'before') return listed(ears().map((one) => one.name))
      sound.hear(name)
      return undefined
    },
    keys: [
      { key: 'a', name: 'a', text: 'original / you', value: () => (sound.ear.value === 'you' ? 'original' : 'you') },
      { key: 'y', name: 'y', text: 'you / before', value: () => (sound.ear.value === 'before' ? 'you' : 'before'), isOn: isFinished },
    ],
  }
}

export const hearing = (page: Page): Command[] => {
  const { view, sound, songs, selected, goTo } = page
  return [
    hear(page),
    picks(
      {
        verb: 'music',
        takes: '<on>',
        about: 'the music on or off, to hear a voice alone',
        choices: () => MUSIC,
        now: () => (sound.alone.value ? 'off' : 'on'),
        needs: () => inForm(page),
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
}
