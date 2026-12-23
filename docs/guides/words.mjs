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

const INTO = { k: (hz) => hz / 1000, m: (seconds) => seconds * 1000, p: (share) => share * 100 }

/**
 * Sentences of a page whose number is no longer the code's. Each of `repeated` is what the page says, and a file and a
 * pattern for where the code has the number: `#` in both. `#k` is in Hz there, `#m` in seconds and `#p` a share of 1.
 * The last one is how often it is said, if more than once.
 */
export function staleNumbers(page, repeated) {
  const text = read(page)
  return repeated.flatMap(([says, path, pattern, times = 1]) => {
    const found = new RegExp(pattern.replaceAll('#', String.raw`([\d._]+)`)).exec(read(path))
    if (!found) return [`${path} no longer has the number that ${page} repeats in "${says}"`]
    const numbers = found.slice(1).map((number) => Number(number.replaceAll('_', '')))
    const now = says.replace(/#([kmp]?)/g, (_, unit) => {
      const number = numbers.shift()
      return String(Number((INTO[unit]?.(number) ?? number).toFixed(3)))
    })
    return text.split(now).length > times ? [] : [`${page} should say "${now}", as core does`]
  })
}

/** Says what is wrong and ends the program accordingly. */
export function report(wrong, fine) {
  console.log(wrong.length ? wrong.join('\n') : fine)
  process.exit(wrong.length ? 1 : 0)
}
