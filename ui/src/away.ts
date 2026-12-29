/** The finished song of a take that nobody looks at. */
import type { api as realApi } from './api'
import { FIVE } from './chain'
import type { Song } from './types'
import { type Left, wantedOf } from './wanted'

type Given = { api: Pick<typeof realApi, 'finish'>; refreshList: () => Promise<void> }

/** Makes the song of a new take whose form was left, with every block as it comes. */
export const finishingAway = ({ api, refreshList }: Given) =>
  async function finishAway({ name, check }: Song, anyway: boolean): Promise<string | null> {
    if (!check) return null
    const asItComes: Left = { setup: { chain: FIVE, live: new Set(), yours: new Set() }, held: new Set() }
    try {
      await api.finish(name, { take: check.time, ...wantedOf(asItComes), anyway })
    } catch (e) {
      return `finish  ${name}: ${e instanceof Error ? e.message : String(e)}`
    }
    await refreshList().catch(() => undefined)
    return `finish  ${name} is finished, and in your songs`
  }
