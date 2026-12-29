import { addingCommands } from './adding'
import { careCommands } from './care'
import { coverCommands } from './covering'
import { dawCommands } from './daw-page'
import { layoutCommands, lookCommand } from './layouts'
import type { Command } from './line'
import { finishCommands } from './finishing'
import { mixing } from './mixing'
import { type FromList, type Page, choices, first, firstForBlocks, picks } from './page'
import { DOTS } from './parts/kept'
import type { DITHERS } from './parts/screen'
import { THEMES } from './parts/themes'
import { PAIRS } from './parts/typefaces'
import { hearing, playing } from './playing'
import { takeCommands } from './takes'

const WEAVES = choices({ bayer: 'an even weave', dots: 'round dots, like print', lines: 'stripes', noise: 'grain' } satisfies Record<keyof typeof DITHERS, string>)
const SIZES = ['fine', 'as drawn', 'coarse', 'very coarse']

function looks({ tried, ...kept }: Page['look']): Command[] {
  /** One of these is on the screen while you pass it, and kept once you take it. */
  const worn = (what: keyof typeof kept, command: FromList) =>
    picks(
      {
        ...command,
        now: () => kept[what].value,
        try(name) {
          tried.value = { [what]: name }
          return () => (tried.value = {})
        },
      },
      (name) => (kept[what].value = name),
    )
  return [
    worn('theme', { verb: 'theme', takes: '<name>', about: 'colors', choices: () => THEMES.map(({ name, mood }) => ({ name, about: mood })), keys: [{ key: 't', name: 't', text: 'theme' }] }),
    worn('faces', { verb: 'font', takes: '<name>', about: 'a pair of faces, for titles and for text', choices: () => PAIRS.map(({ name, mood }) => ({ name, about: mood })), keys: [{ key: 'f', name: 'f', text: 'font' }] }),
    worn('dither', { verb: 'dither', takes: '<name>', about: 'what the pictures are woven from', choices: () => WEAVES }),
    worn('dots', { verb: 'dots', takes: '<2-5>', about: 'how big the dots are', choices: () => DOTS.map((name, i) => ({ name, about: SIZES[i] ?? '' })) }),
  ]
}

/** What the server said no to is old news once you do something else. */
const movingOn = ({ care, finishing }: Page, command: Command): Command => ({
  ...command,
  run(value) {
    care.wrong.value = ''
    finishing.wrong.value = ''
    return command.run(value)
  },
})

/** The panes stand behind the finished song, so asking for one leads to them. The look stands above it. */
const leading = ({ adding }: Page, command: Command): Command => ({
  ...command,
  run(value) {
    const answer = command.run(value)
    if (typeof answer !== 'string' && value !== 'look' && adding.shown.value === 'finished') adding.close()
    return answer
  },
})

/** Everything you can do on the page. A new screen adds what it can do here, and nowhere else. */
const all = (page: Page): Command[] => [
  ...playing(page), ...hearing(page),
  ...mixing(page), ...dawCommands(page.daw),
  ...layoutCommands(page.layouts, () => firstForBlocks(page), () => (page.view.value.kind === 'song' ? undefined : first(page))).map((one) => leading(page, one)),
  lookCommand(page.layouts), ...looks(page.look), ...addingCommands(page), ...coverCommands(page), ...careCommands(page), ...takeCommands(page), ...finishCommands(page),
]

export const commandsOf = (page: Page): Command[] => all(page).map((command) => movingOn(page, command))
