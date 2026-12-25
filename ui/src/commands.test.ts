import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, shallowRef } from 'vue'
import { BLOCKS } from './blocks'
import { commandsOf } from './commands'
import { installAudio, starts } from './fake-audio'
import { harness, settle } from './fake-brain'
import { song, tick } from './fixtures'
import { createLine } from './line'
import { chainOf } from './parts/stamps'
import { isSame } from './rack'
import type { Opened } from './racks'
import type { View } from './session'
import { createSound } from './sound'
import { partsOf } from './timeline'
import { createUndo } from './undo'

let card: ReturnType<typeof installAudio>
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval'] })
  card = installAudio(60)
})
afterEach(() => void vi.unstubAllGlobals())

const NAMES = ['Night train', 'スノハレ', 'off']
const night = song('Night train', { sections: [[0, 10, 'Intro', null], [10, 25.2, 'Verse', null], [25.2, 40, 'Chorus', null], [40, 60, 'Chorus', null]] })

/** The page with a song on it, or with whatever else it shows. */
function page(shown: View = { kind: 'song', song: night }, names: readonly string[] = NAMES, first: string | null = 'Night train', mix: Opened = { kind: 'none' }) {
  const [view, selected, went] = [ref(shown), ref(first), ref<string[]>([])]
  const songs = ref(names.map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })))
  const look = { theme: ref('signal'), faces: ref('pixel'), dither: ref('bayer'), dots: ref('3'), tried: ref({}) }
  const sound = createSound()
  if (shown.kind === 'song') sound.load(shown.song)
  const parts = computed(() => (view.value.kind === 'song' ? partsOf(view.value.song) : []))
  const goTo = (name: string) => {
    went.value.push(name)
    selected.value = name
  }
  const opened = shallowRef(mix)
  const commands = commandsOf({ opened, songs, selected, view, sound, look, parts, goTo, leave: () => void went.value.push('today') })
  const line = createLine(commands, () => mix.kind === 'ready' && mix.undo.begin())
  function type(text: string) {
    line.open(text)
    line.press({ key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 })
    return `${line.said.value.isWrong ? '! ' : ''}${line.said.value.text}`
  }
  /** Everything about the page that a command can change. */
  const state = () => ({
    ear: sound.ear.value, alone: sound.alone.value, time: sound.time.value, loop: sound.loop.value, playing: sound.playing.value,
    look: [look.theme.value, look.faces.value, look.dither.value, look.dots.value], tried: look.tried.value, song: selected.value, went: went.value,
  })
  return { commands, line, type, sound, look, state, went }
}

describe('the commands of the page', () => {
  it('stand in the style guide the way the list shows them, and so do their keys', () => {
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
        expect(commands.find((one) => one.verb === verb)?.now?.(), `${verb} ${name}`).toBe(name)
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

describe('the chain', () => {
  async function mix() {
    const { rack: open, sent } = harness()
    const rack = await open()
    const here = page(undefined, undefined, undefined, { kind: 'ready', rack, undo: createUndo({ now: rack.now, go: rack.go, isSame }) })
    /** What the blocks say, once meek has listened again. */
    const says = async () => {
      await settle()
      return chainOf(rack).map(({ name, value, word }) => `${name} ${value} ${word}`)
    }
    /** And what is heard. */
    const all = async () => [await says(), sent.at(-1)]
    return { ...here, rack, says, all }
  }

  it('goes back and on again through every change to the sound, and to what each block said', async () => {
    const { type, line, rack, says, all } = await mix()
    const first = await all()
    expect(first[0]).toEqual(['eq 0 bands dull', 'comp 4.0:1 uneven', 'verb 1.40 s dry', 'echo 400 ms missing', 'fader 0.0 dB too quiet'])
    const steps = [
      () => expect(type('eq 1 6k +5')).toBe('eq  1 5.00 kHz 0.0 dB → 6.00 kHz +5.0 dB'),
      () => expect(type('COMP Threshold −24')).toBe('comp  threshold 0.0 dB → -24.0 dB'),
      () => {
        for (const [i, ratio] of ['3.5', '3.2', '3'].entries()) line.act('comp', `ratio ${ratio}`, i > 0)
        expect(line.said.value.text, 'a drag is one step').toBe('comp  ratio 4.0:1 → 3.0:1')
      },
      () => expect(type('bypass verb')).toBe('bypass verb'),
      () => void rack.fix('level'),
    ]
    const seen = [first]
    for (const step of steps) {
      if (step === steps.at(-1)) line.act('fader')
      step()
      seen.push(await all())
      for (const nothing of ['hear original', 'comp', 'comp ratio 99', 'comp ratio 3 4', 'echo time 400']) type(nothing)
    }
    expect(seen.at(-1)?.[0]).toEqual(['eq 1 band match', 'comp 3.0:1 match', 'verb 1.40 s off', 'echo 400 ms missing', 'fader +4.0 dB match'])
    for (const before of seen.slice(0, -1).toReversed()) {
      type('undo  what came of it')
      expect(await all()).toEqual(before)
    }
    expect(type('undo')).toBe('! undo: nothing was changed yet')
    for (const after of seen.slice(1)) {
      type('redo')
      expect(await all()).toEqual(after)
    }
    expect([type('undo'), type('undo')]).toEqual(['undo  fader level +4.0 dB → 0.0 dB, fader moves on → off', 'undo  verb on'])
    type('comp  ratio 3.0:1 → 2.0:1')
    expect((await says())[1], 'an answer can be typed too').toBe('comp 2.0:1 match')
    expect(type('redo')).toBe('! redo: nothing was undone just now')
  })

  it('opens the block that is asked for, and says what works', async () => {
    const { type, line, rack } = await mix()
    const press = (key: string) => {
      line.keys.value.find((one) => one.key === key)?.press()
      return [line.said.value.text, rack.open.value]
    }
    expect([press('['), press(']'), press(']')], 'round and round').toEqual([['fader', 'level'], ['eq', 'eq'], ['comp', 'comp']])
    expect([type('verb'), rack.open.value]).toEqual(['verb', 'room'])
    expect(press('b')).toEqual(['bypass verb', 'room'])
    expect(['comp ratio 99', 'echo feedback -5', 'comp knee 3', 'eq 1 loud', 'bypass gate'].map(type)).toEqual([
      '! comp: ratio 1.0:1 to 12.0:1',
      '! echo: feedback 3 % to 89 %',
      '! comp: threshold, ratio',
      expect.stringMatching(/^! eq: 1 such as 3\.2k \+2/),
      '! bypass: eq, comp, verb, echo, fader',
    ])
    const rows = (text: string) => {
      line.open(text)
      return line.hints.value.map((hint) => hint.text)
    }
    expect([rows('comp'), rows('comp r'), rows('comp ratio 3')]).toEqual([['comp', 'comp <setting>'], ['comp ratio <ratio>', 'comp threshold <dB>'], ['comp ratio <ratio>']])
  })
})

describe('without a song', () => {
  it('whatever needs one says what to do first, and the rest works', () => {
    const says = (view: View) => ['play', 'stop', 'go 5', 'repeat off'].map((text) => page(view).type(text))
    expect(new Set(says({ kind: 'loading' }).map((said) => said.replace(/^! \w+/, '')))).toEqual(new Set([': wait for the song to load']))
    expect(says({ kind: 'failed', message: 'its file is damaged' })[0]).toBe('! play: open another song, or see today’s page')
    const { type, went, state } = page({ kind: 'empty' })
    expect(['theme ice', 'hear original', 'song スノハレ', 'today'].map(type)).toEqual(['theme ice', 'hear original', 'song スノハレ', 'today'])
    expect([went.value, state().ear]).toEqual([['スノハレ', 'today'], 'original'])
  })

  it('or without any, whatever is refused still says what works', () => {
    const lost: View = { kind: 'failed', message: 'nobody answers' }
    const views: View[] = [{ kind: 'loading' }, { kind: 'empty' }, lost]
    for (const view of views) {
      for (const { verb } of page(view, []).commands) expect(page(view, []).type(`${verb} nothing like it`), `${verb}, ${view.kind}`).toMatch(/^! \w+: \w/)
    }
    const says = (view: View, opened: string | null) => ['play', 'song Night train'].map((text) => page(view, [], opened).type(text))
    const add = ['! play: add a song on today’s page', '! song: add a song on today’s page']
    expect(says({ kind: 'empty' }, null)).toEqual(add)
    expect(says(lost, 'Night train'), 'only the song in the address isn’t there').toEqual(add)
    expect(says(lost, null), 'the list of songs never came').toEqual(['! play: reload this page', '! song: reload this page'])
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
