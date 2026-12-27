import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { installAudio } from './fake-audio'
import { harness, settle } from './fake-brain'
import { drawable } from './fake-draw'
import { page } from './fake-page'
import FinishedPane from './FinishedPane.vue'
import finishedText from './FinishedPane.vue?raw'
import { song } from './fixtures'
import Button from './parts/Button.vue'
import buttonText from './parts/Button.vue?raw'
import Pane from './parts/Pane.vue'
import paneText from './parts/Pane.vue?raw'
import { isSame } from './rack'
import type { CoreBlock, Wanted } from './types'
import { createUndo } from './undo'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())
drawable([[FinishedPane, finishedText], [Button, buttonText], [Pane, paneText]])
const drawn: Component = FinishedPane

/** Meek finds no echo for the song, and one for its chorus. */
function found(b: CoreBlock): CoreBlock {
  if (b.lock || b.kind !== 'echo') return b
  return { ...b, set: { ...b.set, level: -40 }, own: [{ part: 'Chorus', set: { level: -9 }, auto: ['level'] }] }
}

it('an echo that only the chorus has is off there too once you turn it off, and the pane says so', async () => {
  const rack = await harness().rack()
  const undo = createUndo({ now: rack.now, go: rack.go, isSame })
  const view = { kind: 'song' as const, song: song('kite', { finished: null, check: { time: 'v1', input: 'x.wav', source: 'vocal', lag_ms: 0, corr: 1 } }) }
  const { type, line, meek, finishing } = page(view, ['kite'], 'kite', { kind: 'ready', rack, undo })
  const asked: Wanted[] = []
  meek.api.finish = async (_, wanted) => {
    asked.push(wanted)
    const { steps, sends, fader } = wanted.chain
    return { id: 'a', seconds: 72.9, file: 'kite.wav', loud: 'as loud as the original', live: '', says: [{ text: 'the chorus has an echo', line: 'echo' }], chain: { steps, sends: sends.map(found), fader } }
  }
  meek.api.finished = async () => new Blob(['a'])
  const finished = async () => {
    type('finish')
    await settle()
    await settle()
    const echo = asked.at(-1)?.chain.sends[1]
    return [echo?.lock, echo?.own]
  }
  const pane = () => renderToString(h(drawn, { finishing, line, song: 'kite', parts: [], voices: {}, head: 0, isNarrow: true, isPlaying: false }))

  await finished()
  expect(await pane()).toContain('What meek can’t change')
  expect(type('echo send off')).toBe('echo  send off, in the Chorus too')
  const text = await pane()
  for (const words of ['What you turned in echo now counts in the Chorus too', 'What meek said of the song before']) expect(text).toContain(words)
  expect([type('undo'), finishing.word.value]).toEqual(['undo  echo in the Chorus', 'save'])

  type('echo send -12')
  expect(type('echo send off').endsWith('off, in the Chorus too'), 'also by way of another amount').toBe(true)
  expect(await finished(), 'and meek doesn’t find it anew').toEqual([true, undefined])
})
