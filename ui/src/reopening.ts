/** A finished song is still there after a reload, after another song, and the next day: its blocks as they were left, its file to play and to save. */
import { toRaw, watch } from 'vue'
import type { Given, Kept, Made } from './finishing'
import { decoded } from './sound'
import type { Finished } from './types'
import { leftBy } from './wanted'

/** The file, and its sound if there is room for it. */
export async function fetched(api: Given['api'], name: string, id: string): Promise<Pick<Made, 'blob' | 'sound'>> {
  const blob = await api.finished(name, id)
  return { blob, sound: await blob.arrayBuffer().then(decoded).catch(() => null) }
}

export function openAgain({ api, opened, review, tell, reopen }: Given, { song, visit, rack, made, back, coming }: Kept) {
  /** Fetches the file for blocks that are set already. */
  async function fetchFor(finished: Finished, from: NonNullable<Kept['coming']['value']>) {
    const { chain: _, ...about } = finished
    coming.value = from
    const file = await fetched(api, from.song, about.id).catch(() => null)
    // One that was being made when the page was loaded has taken its place by now.
    const newer = file ? null : await api.song(from.song).then((now) => now.finished ?? null, () => null)
    if (coming.value !== from) return
    coming.value = null
    // You may have turned something and have another one by now.
    if (made.value) return
    if (file) made.value = { ...about, ...from, ...file }
    else if (newer && newer.id !== about.id) reopen(from.song)
    else tell(`song ${from.song}  its finished song can’t be opened. finish makes it again`)
  }

  // With other parts the same take has another rack and the same way back, and what is set in it stays.
  watch(
    () => (opened.value.kind === 'ready' ? opened.value.undo : null),
    (undo) => {
      const [now, open] = [rack.value, song.value]
      // The blocks go on to a thread of their own, which takes nothing that Vue watches.
      const finished = toRaw(open?.finished)
      if (!undo || !now || !open?.check || !finished) return
      const { setup, held } = leftBy(now.now(), finished)
      // One step back is the take without anything.
      undo.begin()
      now.go(setup)
      held.forEach(review.keep)
      back.value = now.now()
      void fetchFor(finished, { song: open.name, take: open.check.time, visit: visit.value, setup: now.now(), held })
    },
    { flush: 'sync' },
  )
}
