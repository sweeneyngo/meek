/** Which DAW you mix in, for the mixer on the new page. */
import { computed } from 'vue'
import { DAWS, type Daw } from './daw'
import { type Command, listed } from './line'
import { kept } from './parts/kept'

export const labelOf = (id: Daw) => DAWS.find((d) => d.id === id)?.label

export function createDawPage() {
  /** The choice of today's page, so it carries over. */
  const picked = kept('meek daw', 'reaper', (id) => DAWS.some((d) => d.id === id))
  const daw = computed(() => DAWS.find((d) => d.id === picked.value)?.id ?? 'reaper')
  const pick = (id: Daw) => (picked.value = id)
  return { daw, pick }
}
export type DawPage = ReturnType<typeof createDawPage>

export function dawCommands({ daw, pick }: DawPage): Command[] {
  const labels = DAWS.map(({ label }) => label)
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
  ]
}
