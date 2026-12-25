// Takes every picture in ../pictures again, from this prototype. Needs `pnpm -C ui install`, Chrome and ffmpeg.
// Parts with a drawing in docs/drawings are left out: GitHub draws those with the real parts.
//   node docs/style-guide/prototype/take-pictures.mjs                   all of them
//   node docs/style-guide/prototype/take-pictures.mjs Knob layout-look  only these
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(new URL('../../../ui/package.json', import.meta.url))('playwright')
const page_ = new URL('index.html', import.meta.url).href
const out = fileURLToPath(new URL('../pictures/', import.meta.url))
const only = process.argv.slice(2)
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
async function open(url, size) {
  const page = await browser.newPage({ ...size, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
  return page
}
/** 256 colors are enough for these, and a quarter of the size. */
async function keep(name, target) {
  if (only.length && !only.includes(name)) return
  const raw = `${out}${name}.raw.png`
  await target.screenshot({ path: raw })
  const palette =
    '[0]split[a][b];[a]palettegen=max_colors=256:stats_mode=single:reserve_transparent=0[p];[b][p]paletteuse=dither=none'
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    raw,
    '-filter_complex',
    palette,
    '-pix_fmt',
    'pal8',
    `${out}${name}.png`,
  ])
  rmSync(raw)
}

const guide = await open(page_, { viewport: { width: 764, height: 900 }, deviceScaleFactor: 2 })
const isDrawn = (name) => existsSync(new URL(`../../drawings/${name}.txt`, import.meta.url))
const parts = (await guide.$$eval('.guide-parts > article', (all) => all.map((a) => a.id))).filter((name) => !isDrawn(name))
for (const name of parts) await keep(name, guide.locator(`#${name} .guide-stage`))
const grids = ['Themes', 'Faces'].filter((name) => !isDrawn(name.toLowerCase()))
for (const name of grids) await keep(name.toLowerCase(), guide.locator(`#group-${name} .guide-grid`))
const layouts = ['bench', 'focus', 'review', 'console', 'library', 'look'].map((layout) => ({
  name: `layout-${layout}`,
  query: `screen=${layout}`,
  viewport: { width: 1512, height: 773 },
}))
const phones = ['path', 'words', 'page', 'mix', 'block', 'add', 'small', 'lying', 'typing'].map((row) => ({
  name: `phone-${row}`,
  query: `phones=${row}`,
  viewport: { width: 2000, height: 1000 },
  of: '.guide-phones',
}))
const screens = [...layouts, ...phones].map(async ({ name, query, viewport, of }) => {
  if (only.length && !only.includes(name)) return
  const screen = await open(`${page_}?${query}`, { viewport })
  await keep(name, of ? screen.locator(of) : screen)
  await screen.close()
})
await Promise.all(screens)
await browser.close()
const count = only.length || parts.length + grids.length + screens.length
console.log(errors.length ? errors.join('\n') : `${count} pictures, no errors`)
process.exit(errors.length ? 1 : 0)
