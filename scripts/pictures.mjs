// Takes every picture that a script can take: what docs/drawings draws, and what the README and the guides show of the site.
//   node scripts/pictures.mjs <folder with the built site>
// They go into its folder `pictures`, and online with it. Needs Chrome. A drawing that can't be drawn fails.
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { openSite } from './chrome.mjs'

const [, , built] = process.argv
if (!built) throw new Error('say which folder has the built site')
const DRAWINGS = new URL('../docs/drawings/', import.meta.url)
const out = join(built, 'pictures')
mkdirSync(out, { recursive: true })
const { address, chrome, close } = await openSite(built)
const wrong = []

/** At twice their size, except where that says otherwise. */
async function open(path, width, height = 900, deviceScaleFactor = 2) {
  const page = await chrome.newPage({ viewport: { width, height }, deviceScaleFactor, reducedMotion: 'reduce' })
  page.on('pageerror', ({ message }) => wrong.push(`${path || 'the page'}: ${message}`))
  await page.goto(address + path, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  // A header that sticks to the top would cover what is photographed, and a small drawing needs no room below it.
  await page.addStyleTag({ content: 'header { position: static !important } .drawn { min-height: 0 !important }' })
  return page
}
const keep = (target, name) => target.screenshot({ path: join(out, `${name}.png`) })

/** Every drawing is typed into the parts page, where anyone can try the same lines. At this width it is 740px wide. */
async function draw(file) {
  const page = await open('parts/', 772)
  await page.locator('#draw textarea').fill(readFileSync(new URL(file, DRAWINGS), 'utf8').trimEnd())
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
  await page.evaluate(() => document.fonts.ready)
  const said = await page.locator('#draw .wrong p').allTextContents()
  wrong.push(...said.map((what) => `docs/drawings/${file} ${what}`))
  await keep(page.locator('#draw .drawn'), file.replace(/\.txt$/, ''))
  await page.close()
}

async function takeGuides() {
  const [narrow, wide] = await Promise.all([open('guides/', 772), open('guides/', 1240)])
  // Without the word that starts the sound.
  await narrow.addStyleTag({ content: '.card .is-dim:first-child { display: none }' })
  await keep(narrow.locator('.sum'), 'apart')
  await keep(narrow.locator('#ears .cards'), 'ears')
  await keep(wide.locator('.files'), 'trust')
  await keep(wide.locator('.mixer'), 'daw')
  await Promise.all([narrow.close(), wide.close()])
}

/** meek's own page with two units done and the third one open. */
async function takePage() {
  const page = await open('', 1440, 800, 1)
  const button = (name) => page.getByRole('button', { name, exact: true })
  for (const next of ['Next: Compressor', 'Next: Reverb']) {
    await button('Set it for me').click()
    await button(next).click()
  }
  await button('Set it for me').waitFor()
  await page.mouse.move(0, 0)
  await keep(page, 'page')
  await page.close()
}

const files = readdirSync(DRAWINGS).filter((name) => name.endsWith('.txt'))
await Promise.all([...files.map(draw), takeGuides(), takePage()])
await close()
console.log(wrong.length ? wrong.join('\n') : `${readdirSync(out).length} pictures, ${files.length} of them drawn`)
process.exit(wrong.length ? 1 : 0)
