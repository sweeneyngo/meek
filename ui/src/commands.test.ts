import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BLOCKS } from './blocks'
import { installAudio, starts } from './fake-audio'
import { page } from './fake-page'
import { tick } from './fixtures'
import type { View } from './session'

let card: ReturnType<typeof installAudio>
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval'] })
  card = installAudio(60)
})
afterEach(() => void vi.unstubAllGlobals())

/** What is deleted isn't in use after it, and no row of its list may be lit for Enter to take. */
const inUseAfter = (verb: string, name: string) => (verb === 'delete' ? undefined : name)

describe('the commands of the page', () => {
  it('stand in the style guide the way the list shows them, and so do their keys. What is not there yet says so', () => {
    const guide = readFileSync(new URL('../../docs/style-guide/commands.md', import.meta.url), 'utf8')
    const { commands, line } = page()
    // The guide has one line for all blocks.
    const blocks = Object.values(BLOCKS).map(({ name }) => name)
    const written = commands.flatMap(({ verb, takes, alone }) => {
      const name = blocks.includes(verb) ? '<block>' : verb
      return [...(takes === undefined || alone !== undefined ? [name] : []), ...(takes === undefined ? [] : [`${name} ${takes}`])]
    })
    expect(written.filter((text) => !guide.includes(`| \`${text}\` |`))).toEqual([])
    const keys = guide.slice(0, guide.indexOf('## Commands'))
    expect(line.keys.value.filter(({ name }) => !keys.includes(`\`${name}\``))).toEqual([])

    const named = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map(([, name = '']) => name)
    const later = named(/^Not on the page yet: .*$/m.exec(guide)?.[0] ?? '')
    const rows = (text: string) => [...text.matchAll(/^\| (`.*?`) \| /gm)].flatMap(([, cell = '']) => named(cell))
    const works = new Set([...commands.map(({ verb }) => verb), '<block>', 'Esc', '/', ...commands.flatMap(({ keys: own = [] }) => own.map(({ name }) => name))])
    const told = [...rows(keys), ...rows(guide.slice(keys.length)).map((text) => text.split(' ')[0] ?? '')]
    expect(new Set(told.filter((name) => !works.has(name)))).toEqual(new Set(later.filter((name) => !name.includes(' '))))
  })

  it('have one meaning each', () => {
    const { commands, line } = page()
    for (const all of [commands.map(({ verb }) => verb), line.keys.value.map(({ key }) => key)]) expect(new Set(all).size).toBe(all.length)
  })

  it('take whatever is on their list, which is then the one in use', () => {
    for (const { verb, choices, now } of page().commands) {
      for (const { name } of choices?.() ?? []) {
        const { type, commands } = page()
        expect(type(`${verb} ${name}`)).toBe(`${verb} ${name}`)
        expect(commands.find((one) => one.verb === verb)?.now?.(), `${verb} ${name}`).toBe(inUseAfter(verb, name))
      }
      if (now) expect(page().type(`${verb} nothing like it`)).toMatch(`! ${verb}: `)
    }
  })

  it('do the same as their keys', async () => {
    for (const { key, name } of page().line.keys.value.slice(0, -1)) {
      for (const before of [[], ['hear original', 'music off', 'go 12.5', 'play']]) {
        const [pressed, typed] = [page(), page()]
        for (const text of before) [pressed, typed].forEach(({ type }) => type(text))
        await tick()
        pressed.line.keys.value.find((one) => one.key === key)?.press()
        if (pressed.line.typed.value !== null || pressed.line.said.value.isWrong) continue
        expect(typed.type(pressed.line.said.value.text), name).toBe(pressed.line.said.value.text)
        await tick()
        expect(typed.state(), `${name} after ${before.join(', ') || 'nothing'}`).toEqual(pressed.state())
      }
    }
  })

  it('go back and forth by key, where a key is for both ways', () => {
    const { line, type } = page()
    const twice = (key: string) => [1, 2].map(() => {
      line.keys.value.find((one) => one.key === key)?.press()
      return line.said.value.text
    })
    expect([twice('a'), twice('v')]).toEqual([['hear original', 'hear you'], ['music off', 'music on']])
    type('hear original')
    type('music off')
    expect([twice('a'), twice('v')]).toEqual([['hear you', 'hear original'], ['music on', 'music off']])
  })
})

describe('go', () => {
  it('takes minutes and seconds, or just seconds', () => {
    const { type, sound } = page()
    const at = (text: string) => {
      type(`go ${text}`)
      return sound.time.value
    }
    expect(['0:25', '0:25.25', '7', '1:00', '0'].map(at)).toEqual([25, 25.25, 7, 60, 0])
  })

  it('takes a few seconds on or back, and stops at the ends of the song', () => {
    const { type, sound } = page()
    const at = (text: string) => {
      type(`go ${text}`)
      return sound.time.value
    }
    expect(['+5', '+ 2.5', '-1', '−1', '-99', '+99'].map(at)).toEqual([5, 7.5, 6.5, 5.5, 0, 60])
  })

  it('refuses a time that isn’t in the song', () => {
    const { type, sound } = page()
    type('go 12')
    for (const text of ['1:01', '99:00', 'home', '1:2:3', '', '--5']) expect(type(`go ${text}`), text).toBe('! go: 0:00 to 1:00, or +5 and -5')
    expect(sound.time.value).toBe(12)
  })
})

describe('play and stop', () => {
  it('do nothing more when that is how it is already', async () => {
    const { type, sound } = page()
    type('stop')
    expect(sound.playing.value).toBe(false)
    type('play')
    await sound.play()
    card.run(2)
    const before = starts(card.context(), 'vocal')
    type('play')
    await tick()
    expect([sound.playing.value, starts(card.context(), 'vocal')]).toEqual([true, before])
    expect([type('stop'), sound.playing.value]).toEqual(['stop', false])
  })
})

describe('repeat', () => {
  it('keeps to a part until you turn it off, or go somewhere else', () => {
    const { type, sound, commands, line } = page()
    const now = () => commands.find(({ verb }) => verb === 'repeat')?.now?.()
    type('repeat chorus.1')
    expect([sound.loop.value, sound.time.value, now()]).toEqual([[25.2, 40], 25.2, 'chorus.1'])
    type('repeat off')
    expect([sound.loop.value, now()]).toEqual([null, 'off'])
    type('repeat verse')
    line.control('repeat').value['onUpdate:modelValue']()
    expect([sound.loop.value, line.said.value.text], 'or let it go on the strip').toEqual([null, 'repeat off'])
    type('repeat verse')
    type('go 0:50')
    expect(now()).toBe('off')
    expect(type('repeat chorus')).toBe('repeat chorus.1')
    expect(type('repeat solo')).toBe('! repeat: off, intro, verse, chorus.1, chorus.2')
  })
})

describe('without a song', () => {
  it('whatever needs one says what to do first, and the rest works', () => {
    const says = (view: View) => ['play', 'stop', 'go 5', 'repeat off'].map((text) => page(view).type(text))
    expect(new Set(says({ kind: 'loading' }).map((said) => said.replace(/^! \w+/, '')))).toEqual(new Set([': wait for the song to load']))
    expect(says({ kind: 'failed', message: 'its file is damaged' })[0]).toBe('! play: open another song, or add one with new song')
    const { type, went, state } = page({ kind: 'empty' })
    expect(['theme ice', 'hear original', 'song スノハレ'].map(type)).toEqual(['theme ice', 'hear original', 'song スノハレ'])
    expect([went.value, state().ear]).toEqual([['スノハレ'], 'original'])
  })

  it('or without any, whatever is refused still says what works', () => {
    const lost: View = { kind: 'failed', message: 'nobody answers' }
    const views: View[] = [{ kind: 'loading' }, { kind: 'empty' }, lost]
    for (const view of views) {
      for (const { verb } of page(view, []).commands) expect(page(view, []).type(`${verb} nothing like it`), `${verb}, ${view.kind}`).toMatch(/^! [\w-]+: \w/)
    }
    const says = (view: View, opened: string | null) => ['play', 'song Night train'].map((text) => page(view, [], opened).type(text))
    const add = ['! play: add a song with new song', '! song: add a song with new song']
    expect(says({ kind: 'empty' }, null)).toEqual(add)
    expect(says(lost, 'Night train'), 'only the song in the address isn’t there').toEqual(add)
    expect(says(lost, null), 'the list of songs never came').toEqual(['! play: reload this page', '! song: reload this page'])
  })

  it('has a form with nothing behind it that is played or turned, only colors', () => {
    const { type, isForm, sound, layouts } = page()
    isForm.value = true
    expect(['play', 'hear original', 'match', 'comp ratio 3', 'layout focus', 'undo'].filter((text) => !type(text).endsWith(': close the new song first'))).toEqual([])
    expect([sound.playing.value, type('layout look'), layouts.name.value]).toEqual([false, 'layout look', 'look'])
  })
})

describe('a look', () => {
  it('is tried on without being kept', () => {
    const { line, look } = page()
    for (const [text, tried] of [['theme amber', { theme: 'amber' }], ['font arcade', { faces: 'arcade' }], ['dither noise', { dither: 'noise' }], ['dots 5', { dots: '5' }]] as const) {
      line.open(text)
      expect(look.tried.value).toEqual(tried)
    }
    line.close()
    expect([look.tried.value, look.theme.value, look.faces.value, look.dither.value, look.dots.value]).toEqual([{}, 'signal', 'pixel', 'bayer', '3'])
  })

  it('is the only thing that is: what you hear waits for Enter', () => {
    const { line, state } = page()
    const before = state()
    for (const text of ['hear original', 'music off', 'repeat verse', 'song off']) {
      line.open(text)
      expect(state()).toEqual(before)
    }
  })
})
