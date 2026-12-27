import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { draws, mounted } from '../fake-dom'
import type { Damaged, SongSummary } from '../types'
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

beforeAll(() => draws([NewSong, newSongText], [FileDrop, fileDropText], [Button, buttonText], [YourVocal, yourVocalText], [Words, wordsText]))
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

  // Another name starts again, also without what was wrong with the one before.
  song.props['phase'] = { kind: 'failed', file: 'inst', message: 'it broke off' }
  await nextTick()
  song.props['name'] = 'moth'
  await nextTick()
  expect(song.text()).not.toContain('it broke off')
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

it('the list says beside a damaged song what to do about it, and which one has wrong files', async () => {
  const item = (name: string, damaged: Damaged | null) => ({ name, phrases: 0, checked: null, level: null, fixes: null, damaged })
  const items = [item('kite', { what: 'check', why: '' }), item('harbour', null), item('moth', { what: 'song', why: '' }), { ...item('tide', null), wrong: { kind: 'swapped' as const, why: 'the voice is in the off-vocal' } }]
  const rows = (await renderToString(h(SongList, { items }))).split('<li').slice(1)
  expect(rows.map((row) => /Drop your vocal|Add it again|no vocal yet|! the voice is in the off-vocal/.exec(row)?.[0])).toEqual(['Drop your vocal', 'no vocal yet', 'Add it again', '! the voice is in the off-vocal'])
})

it('the list says where you stand with each song, and in grey how many readings are off', async () => {
  const at = (change: Partial<SongSummary>): SongSummary => ({ name: 'kite', phrases: 0, checked: 'today', level: null, fixes: 9, source: 'vocal', finished: null, saved: null, ...change })
  const items = [
    at({ checked: null, source: null, fixes: null }),
    at({}),
    at({ finished: { no: 1, saved: false } }),
    at({ finished: { no: 2, saved: true }, saved: 2, fixes: 0 }),
    at({ saved: 2 }),
    at({ finished: { no: 3, saved: false }, saved: 2 }),
    // A whole mix is never finished, and an older meek doesn't say.
    at({ source: 'mix' }),
    { name: 'kite', phrases: 0, checked: 'today', level: null, fixes: 9 },
  ]
  const rows = (await renderToString(h(SongList, { items }))).split('<li').slice(1)
  expect(rows.map((row) => [...row.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].slice(1).map(([, text]) => text).join(' | '))).toEqual([
    'no vocal yet | ',
    'not finished yet | 9 off',
    'finished, not saved yet | 9 off',
    'saved, take 2 | nothing off',
    'not finished yet, take 2 is saved | 9 off',
    'finished, not saved yet, take 2 is saved | 9 off',
    ' | 9 off',
    ' | 9 off',
  ])
})
