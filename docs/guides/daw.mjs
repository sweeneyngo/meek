// What the guide "In your DAW" needs: the demo's settings, and the code of meek's own page that puts them in each DAW's words.
import { join } from 'node:path'
import { pageModule, writeModules } from './page-code.mjs'
import { OFF, round } from './song.mjs'

/** The compressor's picture shows this many tenths of a second. */
const WORDS = 48
const TENTH = 10

export async function showDaws({ rig, steps, spans, tempo }, site) {
  writeModules(['desk', 'format', 'knobs', 'daw', 'pictures'], join(site, 'meek'))
  const { UNITS, deskFor, uses } = await pageModule('desk')
  const { settings } = steps.at(-1)
  const idle = UNITS.filter((unit) => !uses(settings, unit))
  if (idle.length) throw new Error(`the guide opens every unit, and the demo no longer uses: ${idle.join(', ')}`)
  if (settings.eq.length !== 1) throw new Error(`the guide shows one EQ band, and the demo has ${settings.eq.length}`)
  // What gets to the compressor while someone sings.
  const { heard } = rig.play({ ...OFF, eq: settings.eq })
  const sung = spans.flatMap(([start, end]) => Array.from(heard.subarray(start, end)))
  const words = Array.from({ length: WORDS }, (_, i) => Math.max(...sung.slice(i * TENTH, (i + 1) * TENTH)))
  return { desk: deskFor(settings), tempo, words: words.map((db) => round(db, 1)) }
}
