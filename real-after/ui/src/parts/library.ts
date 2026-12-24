import type { Component } from 'vue'
import type { Part } from './part'

export type Shown = Part & { name: string; component: Component }

/** Every file of a part, so that a new one shows up on its own. */
const files = import.meta.glob<{ default: Component; part: Part }>('./*.vue', { eager: true })

/** The library, by the word that draws each part in a line: `pane`, `words`, `themetile`. */
export const PARTS = new Map<string, Shown>(
  Object.entries(files).map(([path, { default: component, part }]) => {
    const name = path.replace(/^\.\/|\.vue$/g, '')
    return [name.toLowerCase(), { ...part, name, component }]
  }),
)
