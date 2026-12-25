/** Your settings as a mixer on the new page: which DAW you mix in, and whether the mixer stands where the close up does. */
import { computed, ref } from 'vue'
import { DAWS, type Daw } from './daw'
import { type Command, listed } from './line'
import { kept } from './parts/kept'

/** What that pane can show. */
export const CLOSE_UP = 'close up'
export const IN_DAW = 'in your DAW'

export const labelOf = (id: Daw) => DAWS.find((d) => d.id === id)?.label

export function createDawPage() {
  /** The choice of today's page, so it carries over. */
  const picked = kept('meek daw', 'reaper', (id) => DAWS.some((d) => d.id === id))
  const daw = computed(() => DAWS.find((d) => d.id === picked.value)?.id ?? 'reaper')
  const pick = (id: Daw) => (picked.value = id)
  return { daw, pick, shown: ref(CLOSE_UP) }
}
export type DawPage = ReturnType<typeof createDawPage>

/** `needs` says what to do first while there are no settings to show. */
export function dawCommands({ daw, pick, shown }: DawPage, needs: () => string | undefined): Command[] {
  const labels = DAWS.map(({ label }) => label)
  const panes = [
    { name: CLOSE_UP, about: 'both voices, close up' },
    { name: IN_DAW, about: 'every plug-in, as a mixer' },
  ]
  return [
    {
      verb: 'daw',
      takes: '<name>',
      about: 'the DAW you mix in',
      choices: () => labels.map((name) => ({ name, about: '' })),
      now: () => labelOf(daw.value),
      run(name) {
        const to = DAWS.find((d) => d.label === name)
        if (!to) return listed(labels)
        pick(to.id)
      },
    },
    {
      verb: 'show',
      takes: '<what>',
      about: 'the close up, or your settings as a mixer',
      needs,
      choices: () => (needs() === undefined ? panes : []),
      now: () => shown.value,
      run(name) {
        const names = panes.map((one) => one.name)
        if (!names.includes(name)) return listed(names)
        shown.value = name
      },
    },
  ]
}
