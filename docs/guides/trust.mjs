// The guide "How far to trust it": what meek makes of worse and worse files, and of chains it doesn't have.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHAINS } from './chains.mjs'
import { run } from './sound.mjs'
import { FILES, inTurns, tryFiles } from './try-files.mjs'

const TRY = fileURLToPath(new URL('./try-chain.mjs', import.meta.url))

/** Every chain in a process of its own, a few at a time. */
const tryChains = (sounds) =>
  inTurns(CHAINS, 4, async (_, i) => JSON.parse((await run(process.execPath, [TRY, String(i), sounds])).stdout))

export async function showTrust({ clip }, site) {
  const sounds = join(site, 'sound')
  mkdirSync(sounds, { recursive: true })
  const files = await tryFiles(clip)
  const chains = await tryChains(sounds)
  return {
    files: files.map((made, i) => ({ name: FILES[i].name, short: FILES[i].short, ...made })),
    chains: chains.map((made, i) => ({ name: CHAINS[i].name, is: CHAINS[i].is, ...made })),
  }
}

/** The same in a few lines of text, for the build's log. */
export function sayTrust({ files, chains }) {
  const cell = (value, width = 7) => String(value ?? '-').padStart(width)
  const keys = Object.keys(files[0].off).filter((key) => key !== 'delay')
  const echo = (one) => (one ? `${one.ms}/${one.level?.toFixed(1)}` : 'none')
  return [
    `${'a perfect copy, against'.padEnd(24)}${files.map(({ short }) => cell(short, 11)).join('')}`,
    `${'music left over'.padEnd(24)}${files.map(({ left }) => cell(left, 11)).join('')}`,
    `${'lines found'.padEnd(24)}${files.map(({ lines }) => cell(lines, 11)).join('')}`,
    ...keys.map((key) => `${key.padEnd(24)}${files.map(({ off }) => cell(off[key], 11)).join('')}`),
    ...files.map(
      ({ short, off: { delay }, lamps }) =>
        `${short.padEnd(10)} delay ${delay.status}: ${echo(delay.orig)} for ${echo(delay.yours)}. Lamps: ${lamps.join(', ')}`,
    ),
    ...chains.map(
      ({ name, before, after, lamps, settings }) =>
        `${name.padEnd(26)}${cell(before)} to ${cell(after, 5)} dB apart. Lamps: ${Object.values(lamps).join(', ')}. ${JSON.stringify({ ...settings, moves: settings.moves.length })}`,
    ),
  ].join('\n')
}
