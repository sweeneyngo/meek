import { expect, it } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import NewSong from './NewSong.vue'
import SongList from './SongList.vue'
import YourVocal from './YourVocal.vue'

const draw = (part: Component, given: Record<string, unknown>) => renderToString(h(part, given))
/** For every place to drop a file, whether it says this. */
const saidIn = (html: string, what: string) => html.split('class="file-drop').slice(1).map((place) => place.includes(what))

it('says what is wrong in the place where the file was dropped, and beside the song that is damaged', async () => {
  const song = await draw(NewSong, { phase: { kind: 'failed', file: 'inst', message: 'it broke off' } })
  expect(saidIn(song, 'it broke off')).toEqual([false, true, false])
  const vocal = await draw(YourVocal, { song: 'kite', phase: { kind: 'failed', message: 'no voice' } })
  expect(saidIn(vocal, 'no voice')).toEqual([true])

  const item = (name: string, damaged: object | null) => ({ name, phrases: 0, checked: null, level: null, fixes: null, damaged })
  const list = await draw(SongList, { items: [item('kite', { what: 'check', why: '' }), item('harbour', null), item('moth', { what: 'song', why: '' })] })
  const rows = list.split('<li').slice(1)
  expect(rows.map((row) => /Drop your vocal|Add it again|no vocal yet/.exec(row)?.[0])).toEqual(['Drop your vocal', 'no vocal yet', 'Add it again'])
})
