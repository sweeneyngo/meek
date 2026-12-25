import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { type Command, createLine, listed } from './line'

const choices = (names: readonly string[]) => names.map((name) => ({ name, about: `about ${name}` }))

/** A page with a song to play, a theme to wear and songs to open. `did` is what really happened on it. */
function page({ songs: there = ['Night train'], needs }: { songs?: string[]; needs?: string } = {}) {
  const [theme, tried, did, songs] = [ref('signal'), ref<string | null>(null), ref<string[]>([]), ref(there)]
  const isPlaying = ref(false)
  /** Says what works, or does it. */
  const from = (names: readonly string[], set: (name: string) => void) => (name: string) => {
    if (!names.includes(name)) return listed(names)
    did.value.push(name)
    set(name)
  }
  const THEMES = ['signal', 'dark amber', 'amber', 'ice']
  const commands: Command[] = [
    {
      verb: 'play',
      about: 'play the song',
      needs: () => needs,
      run: () => void did.value.push('play'),
      keys: [{ key: ' ', name: 'space', text: 'play', isOn: () => !isPlaying.value }],
    },
    { verb: 'stop', about: 'stop it', run: () => void did.value.push('stop'), keys: [{ key: ' ', name: 'space', text: 'stop', isOn: () => isPlaying.value }] },
    { verb: 'go', takes: '<time>', about: 'a time', run: (time) => (/^[+-]?\d+$/.test(time) ? void did.value.push(time) : 'a number'), keys: [{ key: 'ArrowRight', name: '→', text: '5 s on', value: () => '+5' }] },
    {
      verb: 'theme',
      takes: '<name>',
      about: 'colors',
      choices: () => choices(THEMES),
      now: () => theme.value,
      try(name) {
        tried.value = name
        return () => (tried.value = null)
      },
      run: from(THEMES, (name) => (theme.value = name)),
      keys: [{ key: 't', name: 't', text: 'theme' }],
    },
    { verb: 'song', takes: '<name>', about: 'open another song', choices: () => choices(songs.value), run: (name) => from(songs.value, () => undefined)(name) },
  ]
  const line = createLine(commands)
  const press = (key: string, change = {}) => line.press({ key, shiftKey: false, repeat: false, isComposing: false, keyCode: 0, ...change })
  /** Types it and presses Enter. What stands there afterwards. */
  function type(text: string) {
    line.open(text)
    press('Enter')
    return line.said.value
  }
  const rows = () => line.hints.value.map(({ text }) => text)
  const lit = () => line.hints.value[line.lit.value]?.text
  return { line, press, type, rows, lit, theme, tried, did, isPlaying, songs }
}
const done = (text: string) => ({ text, isWrong: false })
const refused = (text: string) => ({ text, isWrong: true })

describe('a command', () => {
  it('does the same and leaves the same line, whether it is typed or pressed', () => {
    const [typed, pressed] = [page(), page()]
    typed.type('theme amber')
    pressed.line.control('theme').value['onUpdate:modelValue']('amber')
    for (const { line, did, theme } of [typed, pressed]) expect([line.said.value, did.value, theme.value]).toEqual([done('theme amber'), ['amber'], 'amber'])
    expect(typed.line.typed.value, 'and the line is closed again').toBeNull()
  })

  it('is read however it is written', () => {
    for (const text of ['theme amber', '  THEME   Amber ', 'ｔｈｅｍｅ　ａｍｂｅｒ', 'theme\tamber']) expect(page().type(text), text).toEqual(done('theme amber'))
    expect(page().type(' Play  ')).toEqual(done('play'))
  })

  it('may be cut short: Enter takes the row that is lit', () => {
    const { type, line, lit } = page()
    expect(type('pl')).toEqual(done('play'))
    expect(type('theme i')).toEqual(done('theme ice'))
    type('th')
    expect([line.typed.value, lit()], 'it goes on with what there is to pick, from the one in use').toEqual(['theme ', 'theme ice'])
  })

  it('that is refused says what works, and does nothing', () => {
    const { type, did, line } = page()
    expect(type('theme beige')).toEqual(refused('theme: signal, dark amber, amber, ice'))
    expect(type('bake a cake')).toEqual(refused('commands: play, stop, go, theme, song'))
    expect(type('go home')).toEqual(refused('go: a number'))
    expect(type('go')).not.toEqual(done('go'))
    expect(type('play louder')).toEqual(refused('play: nothing comes after it'))
    expect([did.value, line.typed.value]).toEqual([[], null])
  })

  it('says what has to be done first', () => {
    const { type, did } = page({ needs: 'open a song' })
    expect(type('play')).toEqual(refused('play: open a song'))
    expect(did.value).toEqual([])
  })

  it('that is nothing at all leaves everything as it was', () => {
    const { type, line } = page()
    type('play')
    expect(type('   ')).toEqual(done('play'))
    expect(line.typed.value).toBeNull()
  })
})

describe('what fits', () => {
  it('is listed while you type, the best first', () => {
    const { line, rows, lit } = page()
    const at = (text: string) => {
      line.open(text)
      return [rows(), lit()]
    }
    expect(at(''), 'all of it, and nothing is lit yet').toEqual([['play', 'stop', 'go <time>', 'theme <name>', 'song <name>'], undefined])
    expect(at('s')).toEqual([['stop', 'song <name>'], 'stop'])
    expect(at('theme '), 'the one in use').toEqual([['theme signal', 'theme dark amber', 'theme amber', 'theme ice'], 'theme signal'])
    expect(at('theme am')).toEqual([['theme amber', 'theme dark amber'], 'theme amber'])
    expect(at('theme DARK')).toEqual([['theme dark amber'], 'theme dark amber'])
    expect(at('nothing')).toEqual([[], undefined])
    expect(at('go 1'), 'only says what to write, and can’t be picked').toEqual([['go <time>'], undefined])
  })

  it('can be walked through with the arrows, and ends where the list ends', () => {
    const { line, press, lit } = page()
    line.open('theme ')
    const walk = (...keys: string[]) => {
      keys.forEach((key) => press(key))
      return lit()
    }
    expect(walk('ArrowUp')).toBe('theme signal')
    expect(walk('ArrowDown', 'ArrowDown')).toBe('theme amber')
    expect(walk('ArrowDown', 'ArrowDown', 'ArrowDown')).toBe('theme ice')
    line.open('')
    expect(walk('ArrowDown'), 'from an empty line it starts at the top').toBe('play')
    line.open('go 1')
    expect(walk('ArrowDown'), 'a row that only helps stays dark').toBeUndefined()
  })

  it('still has a lit row when it gets shorter under you', () => {
    const { line, press, lit, songs, did } = page({ songs: ['Night train', 'スノハレ', 'ガラス'] })
    line.open('song ')
    line.light(2)
    expect(lit()).toBe('song ガラス')
    songs.value = ['Night train', 'スノハレ']
    expect(lit()).toBe('song スノハレ')
    press('Enter')
    expect(did.value).toEqual(['スノハレ'])
  })

  it('goes into the line with Tab, which moves on once there is nothing to fill in', () => {
    const { line, press } = page()
    line.open('th')
    expect([press('Tab'), line.typed.value]).toEqual([true, 'theme '])
    press('ArrowDown')
    expect([press('Tab'), line.typed.value]).toEqual([true, 'theme dark amber'])
    expect([press('Tab'), line.typed.value]).toEqual([false, 'theme dark amber'])
    line.open('th')
    expect([press('Tab', { shiftKey: true }), line.typed.value], 'and never backwards').toEqual([false, 'th'])
    line.open('')
    expect([press('Tab'), line.typed.value]).toEqual([false, ''])
  })
})

describe('a look', () => {
  it('is tried on while it is lit, and comes off again', () => {
    const { line, press, tried, theme } = page()
    line.open('theme ')
    expect(tried.value).toBe('signal')
    press('ArrowDown')
    expect(tried.value).toBe('dark amber')
    line.open('theme ic')
    expect(tried.value).toBe('ice')
    line.open('theme icy')
    expect(tried.value).toBeNull()
    line.light(0)
    line.open('theme ic')
    expect([press('Escape'), tried.value, theme.value, line.typed.value]).toEqual([true, null, 'signal', null])
  })

  it('stays on once it is taken', () => {
    const { line, press, tried, theme } = page()
    line.open('theme ')
    line.light(3)
    press('Enter')
    expect([tried.value, theme.value]).toEqual([null, 'ice'])
  })
})

describe('the keys in the line', () => {
  it('close it with Esc, or with Backspace once it is empty', () => {
    const { line, press } = page()
    line.open('p')
    expect([press('Backspace'), line.typed.value]).toEqual([false, 'p'])
    line.open('')
    expect([press('Backspace', { repeat: true }), line.typed.value], 'one that is held down only empties it').toEqual([false, ''])
    expect([press('Backspace'), line.typed.value]).toEqual([true, null])
    line.open('theme amb')
    expect([press('Escape'), line.typed.value]).toEqual([true, null])
  })

  it('belong to a Japanese word for as long as it is being typed', () => {
    const { line, press, did } = page()
    line.open('theme amber')
    for (const inWord of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ['Enter', 'Escape', 'ArrowDown', 'Tab']) expect(press(key, inWord), key).toBe(false)
    }
    expect([line.typed.value, line.lit.value, did.value]).toEqual(['theme amber', 0, []])
    press('Enter')
    expect(did.value).toEqual(['amber'])
  })

  it('take only one step when Enter is held down', () => {
    const { line, press, did } = page()
    line.open('th')
    press('Enter')
    expect([press('Enter', { repeat: true }), line.typed.value, did.value], 'it has filled in what to pick from, and picks nothing').toEqual([false, 'theme ', []])
  })

  it('are letters otherwise', () => {
    const { line, press } = page()
    line.open('')
    expect(['t', ' ', '/', 'ArrowLeft', 'Home'].map((key) => press(key))).toEqual([false, false, false, false, false])
  })
})

describe('a key that is held down', () => {
  it('does nothing more once it has opened or closed the line, until it is let go', () => {
    const { line, press } = page()
    /** What a key does when it goes down, and whether each of the three times it is heard is one too many. */
    const hold = (what: () => void) => {
      const first = line.hold({ repeat: false })
      what()
      return [first, line.hold({ repeat: true }), line.hold({ repeat: true })]
    }
    expect(hold(() => line.open('theme ')), 'it opened the line').toEqual([false, true, true])
    expect(hold(() => press('ArrowDown')), 'an arrow or a letter in the line goes on').toEqual([false, false, false])
    expect(hold(() => press('Enter')), 'it ran the command').toEqual([false, true, true])
    expect(hold(() => line.act('go', '+5')), 'an arrow that is for the song goes on').toEqual([false, false, false])
  })

  it('goes on where it writes the text that a line is drawn from', () => {
    const { line } = page()
    line.open('theme ')
    expect(line.hold({ repeat: true })).toBe(false)
  })
})

describe('a name', () => {
  const songs = ['Night train', 'NIGHT TRAIN', 'night  train', 'スノハレ (TV)', 'ガラス', 'play', 'theme amber', '100%', 'a.*b', 'The very last of all the very long names in the list']

  it('can hold spaces, capitals and Japanese, or look like a command', () => {
    for (const name of songs) {
      const { type, did } = page({ songs })
      expect(type(`song ${name}`), name).toEqual(done(`song ${name}`))
      expect(did.value).toEqual([name])
    }
  })

  it('is found by any piece of it', () => {
    const { type, did, line } = page({ songs })
    type('song tv')
    type('song ﾉﾊﾚ')
    type('song very last')
    expect(did.value).toEqual(['スノハレ (TV)', 'スノハレ (TV)', songs.at(-1)])
    line.open('song .*')
    expect(line.hints.value).toHaveLength(1)
  })
})

describe('the keys and controls of the page', () => {
  it('come from the commands, and there is one more to open the line', () => {
    const { line, isPlaying, did } = page()
    const shown = () => line.keys.value.map(({ name, text }) => `${name} ${text}`)
    expect(shown()).toEqual(['space play', '→ 5 s on', 't theme', '/ command'])
    isPlaying.value = true
    expect(shown()).toEqual(['space stop', '→ 5 s on', 't theme', '/ command'])
    const press = (key: string) => line.keys.value.find((one) => one.key === key)?.press()
    press(' ')
    expect(line.said.value).toEqual(done('stop'))
    press('ArrowRight')
    expect([line.said.value, did.value]).toEqual([done('go +5'), ['stop', '+5']])
    press('t')
    expect(line.typed.value, 'one that needs a name opens the line to pick it').toBe('theme ')
    press('/')
    expect(line.typed.value).toBe('')
  })

  it('show what there is and what is in use', () => {
    const { line, did, theme } = page()
    const control = line.control('theme')
    expect(control.value).toMatchObject({ items: ['signal', 'dark amber', 'amber', 'ice'], modelValue: 'signal' })
    theme.value = 'ice'
    expect(control.value.modelValue).toBe('ice')
    control.value['onUpdate:modelValue']('ice')
    expect([line.said.value, did.value], 'also when it is the same one again').toEqual([done('theme ice'), ['ice']])
    control.value['onUpdate:modelValue']()
    expect(line.said.value, 'letting go is a command too').toEqual(refused('theme: signal, dark amber, amber, ice'))
  })

  it('keep the same list for as long as nothing on it changes', () => {
    const { line, theme } = page()
    const control = line.control('theme')
    const before = control.value.items
    theme.value = 'ice'
    expect(control.value.items).toBe(before)
  })
})

it('names as many as there is room for, and counts the rest', () => {
  expect(listed(['a', 'b'])).toBe('a, b')
  expect(listed([])).toBe('')
  expect(listed(Array.from({ length: 90 }, (_, i) => `song ${i + 10}`))).toMatch(/^song 10, song 11.* and 68 more$/)
  expect(listed(['x'.repeat(300), 'y'])).toBe(`${'x'.repeat(300)} and 1 more`)
})
