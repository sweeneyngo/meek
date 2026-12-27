import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Component, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { installAudio } from './fake-audio'
import { drawable } from './fake-draw'
import { bench } from './fake-finish'
import FinishedPane from './FinishedPane.vue'
import finishedText from './FinishedPane.vue?raw'
import Button from './parts/Button.vue'
import buttonText from './parts/Button.vue?raw'
import Pane from './parts/Pane.vue'
import paneText from './parts/Pane.vue?raw'

beforeEach(() => void installAudio(60))
afterEach(() => void vi.unstubAllGlobals())
drawable([[FinishedPane, finishedText], [Button, buttonText], [Pane, paneText]])
const drawn: Component = FinishedPane

it('an echo that only the chorus has is off there too once you turn it off, and the pane says so', async () => {
  const { type, line, asked, answer, finishing } = await bench()
  const pane = () => renderToString(h(drawn, { finishing, line, song: 'night-train', parts: [], voices: {}, head: 0, isNarrow: true, isPlaying: false }))
  type('finish')
  await answer('own echo')
  expect(await pane()).toContain('What meek can’t change')
  expect(type('echo send off')).toBe('echo  send off, in the Chorus too')
  const text = await pane()
  for (const words of ['What you turned in echo now counts in the Chorus too', 'What meek said of the song before']) expect(text).toContain(words)
  expect([type('undo'), finishing.word.value]).toEqual(['undo  echo in the Chorus', 'save'])

  type('echo send -12')
  expect(type('echo send off').endsWith('off, in the Chorus too'), 'also by way of another amount').toBe(true)
  type('finish')
  const echo = asked.at(-1)?.chain.sends[1]
  expect([echo?.lock, echo?.own], 'and meek doesn’t find it anew').toEqual([true, undefined])
})
