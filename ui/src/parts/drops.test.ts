import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { type Component, compile, createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import type { Damaged } from '../types'
import Button from './Button.vue'
import buttonText from './Button.vue?raw'
import FileDrop from './FileDrop.vue'
import fileDropText from './FileDrop.vue?raw'
import NewSong from './NewSong.vue'
import newSongText from './NewSong.vue?raw'
import SongList from './SongList.vue'
import Words from './Words.vue'
import wordsText from './Words.vue?raw'
import YourVocal from './YourVocal.vue'
import yourVocalText from './YourVocal.vue?raw'

/* ---------- pressing, with no browser: what is drawn is kept as plain objects ---------- */
type Box = {
  tag: string
  text: string
  on: Record<string, unknown>
  kids: Box[]
  up: Box | null
  files?: File[]
  value?: string
  addEventListener: (name: string, heard: unknown) => void
  getRootNode: () => null
}
function box(tag: string, text = ''): Box {
  const on: Record<string, unknown> = {}
  return { tag, text, on, kids: [], up: null, addEventListener: (name, heard) => void (on[name] = heard), getRootNode: () => null }
}
function take(child: Box) {
  child.up?.kids.splice(child.up.kids.indexOf(child), 1)
  child.up = null
}
const drawing = createRenderer<Box, Box>({
  createElement: (tag) => box(tag),
  createText: (text) => box('', text),
  createComment: () => box(''),
  setText: (node, text) => void (node.text = text),
  setElementText: (node, text) => void (node.kids = [{ ...box('', text), up: node }]),
  insert(child, parent, anchor) {
    take(child)
    parent.kids.splice(anchor ? parent.kids.indexOf(anchor) : parent.kids.length, 0, child)
    child.up = parent
  },
  remove: take,
  parentNode: (node) => node.up,
  nextSibling: (node) => node.up?.kids[node.up.kids.indexOf(node) + 1] ?? null,
  patchProp: (node, name, _, value) => void (node.on[name] = value),
})
const all = (one: Box): Box[] => [one, ...one.kids.flatMap(all)]
const textOf = (one: Box) => all(one).map(({ text }) => text).join(' ').replace(/\s+/g, ' ').trim()

/** Mounts a part with props that can be changed afterwards. */
function mounted(part: Component, given: Record<string, unknown>) {
  const [root, props] = [box('root'), reactive(given)]
  const app = drawing.createApp({ render: () => h(part, { ...props }) })
  // A part that is made for text asks where to note its file.
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  async function fire(one: Box | undefined, event: string, about: Record<string, unknown> = {}) {
    const heard = one?.on[event]
    const prevented = vi.fn()
    if (typeof heard === 'function') heard({ preventDefault: prevented, target: {}, ...about })
    await nextTick()
    return prevented
  }
  const tagged = (tag: string) => all(root).filter((one) => one.tag === tag)
  const places = () => all(root).filter((one) => String(one.on['class']).startsWith('file-drop'))
  return {
    root,
    props,
    fire,
    tagged,
    text: () => textOf(root),
    /** For every place to drop a file, whether it says this. */
    saidIn: (what: string) => places().map((place) => textOf(place).includes(what)),
    async pick(place: number, name: string) {
      const input = places()[place]?.kids.flatMap(all).find((one) => one.tag === 'input')
      if (!input) return
      input.files = [new File(['x'], name)]
      await fire(input, 'onChange')
    },
    async type(field: number, value: string) {
      const input = tagged('input').filter((one) => one.on['aria-label'] !== undefined)[field]
      if (!input) return
      input.value = value
      await fire(input, 'input')
    },
  }
}

/** Under test a part is only made to be written out as text. This makes it draw as it does in a browser, too. */
beforeAll(() => {
  // v-model asks whether the field it writes to has the focus. A box is in neither of these, whatever they are.
  vi.stubGlobal('Document', Object)
  vi.stubGlobal('ShadowRoot', Object)
  const parts = [[NewSong, newSongText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText]] as const
  for (const [component, source] of parts) {
    const { descriptor } = parse(source)
    const render = compile(descriptor.template?.content ?? '', { prefixIdentifiers: true, bindingMetadata: compileScript(descriptor, { id: 'press' }).bindings ?? {} })
    Object.assign(component, { render })
  }
})
afterAll(() => void vi.unstubAllGlobals())

it('a new song is filled in: it says what is missing or replaced, and hands over what was picked', async () => {
  const listen = vi.fn()
  // A name the command line allows, and a new song here doesn't get.
  const song = mounted(NewSong, { name: '', existing: ['what?'], phase: { kind: 'idle' }, onListen: listen })
  const submit = () => song.fire(song.tagged('form')[0], 'onSubmit')

  await submit()
  expect(song.text()).toContain('Give the song a name.')
  expect(song.saidIn('first.')).toEqual([true, true, false])
  await song.type(0, 'what?')
  expect(song.text()).toContain('You already have what?. This replaces it.')
  expect(song.text()).not.toContain('Give the song a name.')

  await song.pick(0, 'song.wav')
  await song.pick(1, 'off.wav')
  await submit()
  const [name, files, sections] = listen.mock.lastCall ?? []
  expect([name, files.full.name, files.inst.name, files.stem, sections]).toEqual(['what?', 'song.wav', 'off.wav', null, ''])
  // A drop beside the rows is not left to the browser, which would open the file.
  expect(await song.fire(song.tagged('form')[0], 'onDrop')).toHaveBeenCalled()

  song.props['phase'] = { kind: 'failed', file: 'inst', message: 'it broke off' }
  await nextTick()
  expect(song.saidIn('it broke off')).toEqual([false, true, false])
  song.props['phase'] = { kind: 'failed', message: 'they do not line up' }
  await nextTick()
  expect(song.text()).toContain('they do not line up')
  await song.pick(1, 'other.wav')
  expect(song.text()).not.toContain('they do not line up')

  song.props['name'] = 'moth'
  await nextTick()
  await submit()
  expect(song.saidIn('first.')).toEqual([true, true, false])
  expect(listen).toHaveBeenCalledTimes(1)
})

it('your vocal is handed over as what you said it is, and a refusal is said where it was dropped', async () => {
  const pick = vi.fn()
  const vocal = mounted(YourVocal, { song: 'kite', modelValue: 'mix', phase: { kind: 'idle' }, onPick: pick })
  await vocal.pick(0, 'mix.wav')
  expect([pick.mock.lastCall?.[0].name, pick.mock.lastCall?.[1]]).toEqual(['mix.wav', 'mix'])
  vocal.props['phase'] = { kind: 'failed', message: 'no voice' }
  await nextTick()
  expect(vocal.saidIn('no voice')).toEqual([true])
})

it('the list says beside a damaged song what to do about it', async () => {
  const item = (name: string, damaged: Damaged | null) => ({ name, phrases: 0, checked: null, level: null, fixes: null, damaged })
  const items = [item('kite', { what: 'check', why: '' }), item('harbour', null), item('moth', { what: 'song', why: '' })]
  const rows = (await renderToString(h(SongList, { items }))).split('<li').slice(1)
  expect(rows.map((row) => /Drop your vocal|Add it again|no vocal yet/.exec(row)?.[0])).toEqual(['Drop your vocal', 'no vocal yet', 'Add it again'])
})
