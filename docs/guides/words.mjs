// Reads the guides' words out of their Markdown, and finds what they talk about in the source.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const read = (path) => readFileSync(ROOT + path, 'utf8')

/** Text as it is said, without the marks around it. */
export const plain = (text) => text.replaceAll('`', '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
export const inTicks = (text) => [...text.matchAll(/`([^`]+)`/g)].map(([, one]) => one)

/** The parts under a heading: a name for each smaller heading in it, and what is written there, block by block. */
export function partsOf(page, heading) {
  const [, body = ''] = page.split(`\n## ${heading}\n`)
  const [mine] = body.split('\n## ')
  return mine
    .split('\n### ')
    .slice(1)
    .map((part) => {
      const [name, ...blocks] = part.split('\n\n').map((block) => block.trim())
      return { name, blocks: blocks.filter(Boolean) }
    })
}

/** Says what is wrong and ends the program accordingly. */
export function report(wrong, fine) {
  console.log(wrong.length ? wrong.join('\n') : fine)
  process.exit(wrong.length ? 1 : 0)
}
