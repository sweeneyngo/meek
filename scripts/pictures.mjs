// Takes the pictures that go online with the site: what docs/drawings draws, what the README and the guides show of it, and
// the logo on red.
//   node scripts/pictures.mjs <folder with the built site>
// They go into its folder `pictures`. Needs Chrome. It fails if a drawing can't be drawn, if a page doesn't get all of its
// files, or if the README, the docs or a link to a page show a picture that isn't there.
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSite } from './chrome.mjs'

const [, , built] = process.argv
if (!built) throw new Error('say which folder has the built site')
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const ONLINE = 'https://ifuxyl.dev/meek/pictures/'
const out = join(built, 'pictures')
mkdirSync(out, { recursive: true })
const { address, chrome, close } = await openSite(built)
const wrong = []

/** At twice its size, except where that says otherwise. */
async function open(path, width, height = 900, deviceScaleFactor = 2) {
  const page = await chrome.newPage({ viewport: { width, height }, deviceScaleFactor, reducedMotion: 'reduce' })
  const say = (what) => wrong.push(`${path || 'the page'}: ${what}`)
  page.on('pageerror', ({ message }) => say(message))
  page.on('requestfailed', (request) => say(`${request.url()} did not come`))
  page.on('response', (response) => response.status() >= 400 && say(`${response.url()} did not come: ${response.status()}`))
  await page.goto(address + path, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  const broken = await page.evaluate(async () => {
    const tried = [...document.images].map((image) => {
      // One that waits until it is in view would never answer.
      image.loading = 'eager'
      return image.decode().then(() => null, () => image.currentSrc)
    })
    return (await Promise.all(tried)).filter(Boolean)
  })
  broken.forEach((image) => say(`${image} can't be shown`))
  // A header that sticks to the top would cover what is photographed, and a small drawing needs no room below it.
  await page.addStyleTag({ content: 'header { position: static !important } .drawn { min-height: 0 !important }' })
  return page
}
const keep = (target, name) => target.screenshot({ path: join(out, `${name}.png`) })

/** Every drawing is typed into the parts page, where anyone can try the same lines. At this width it is 740px wide. */
async function draw(name) {
  const page = await open('parts/', 772)
  await page.locator('#draw textarea').fill(readFileSync(join(ROOT, 'docs/drawings', `${name}.txt`), 'utf8').trimEnd())
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
  await page.evaluate(() => document.fonts.ready)
  const [drawing, said] = [page.locator('#draw .drawn'), await page.locator('#draw .wrong p').allTextContents()]
  if (await drawing.evaluate((box) => !box.innerText.trim() && !box.querySelector('canvas'))) said.push('! it draws nothing')
  if (await drawing.evaluate((box) => box.scrollWidth > box.clientWidth)) said.push('! it is too wide for a picture')
  wrong.push(...said.map((what) => `docs/drawings/${name}.txt ${what}`))
  await keep(drawing, name)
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

/** meek's own page, with the song stopped in its first line, two blocks set and the third one open. */
async function takePage() {
  const page = await open('', 1440, 800, 1)
  // The blocks come once meek has listened to the vocal. Until then a match is refused.
  await page.locator('[data-pane="block"]').waitFor()
  const { x, y, width, height } = await page.locator('[data-pane="close up"] .plot').boundingBox()
  await page.mouse.click(x + width * 0.3, y + height / 2)
  for (const text of ['match eq', 'match comp', 'verb']) {
    await page.keyboard.press('/')
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    // Until the line says what came of it, the knobs still turn.
    if (text.startsWith('match')) await page.getByText(new RegExp(`${text}\\s+set `)).first().waitFor({ timeout: 20000 })
  }
  wrong.push(...(await page.getByRole('alert').allInnerTexts()).map((said) => `the page says "${said}"`))
  await page.mouse.move(0, 0)
  await keep(page, 'page')
  await page.close()
}

/** For the top of the README, and for wherever someone puts a link to meek. */
async function takeLogo(name, width, height, deviceScaleFactor) {
  const page = await chrome.newPage({ viewport: { width, height }, deviceScaleFactor })
  const drawing = readFileSync(join(ROOT, `docs/logo/${name}.svg`), 'utf8')
  await page.setContent(`<style>body { margin: 0 } svg { display: block }</style>${drawing}`)
  await keep(page, name)
  await page.close()
}

/** A picture that isn't there is only an empty frame, wherever it is shown. */
function findMissing(taken) {
  const docs = readdirSync(join(ROOT, 'docs'), { recursive: true }).filter((name) => name.endsWith('.md'))
  const texts = ['README.md', ...docs.map((name) => join('docs', name))].map((name) => [ROOT, name])
  const pages = ['index.html', 'guides/index.html', 'parts/index.html'].map((name) => [built, name])
  for (const [folder, page] of [...texts, ...pages]) {
    const words = readFileSync(join(folder, page), 'utf8').replace(/```[\s\S]*?```|`[^`]*`/g, '')
    for (const [, path] of words.matchAll(/(?:src="|content="|\]\()([^")\s]+\.(?:png|jpe?g|gif|svg|webp))/g)) {
      const isThere = path.startsWith(ONLINE)
        ? taken.includes(decodeURIComponent(path.slice(ONLINE.length)))
        : /^https?:/.test(path) || existsSync(join(folder, dirname(page), path))
      if (!isThere) wrong.push(`${page} shows ${path}, and that isn't there`)
    }
  }
}

const drawings = readdirSync(join(ROOT, 'docs/drawings')).filter((name) => name.endsWith('.txt'))
const names = drawings.map((name) => name.slice(0, -'.txt'.length))
wrong.push(...names.filter((name) => !/^[\w-]+$/.test(name)).map((name) => `docs/drawings/${name}.txt needs a name without spaces`))
await Promise.all([...names.map(draw), takeGuides(), takePage(), takeLogo('banner', 740, 240, 2), takeLogo('link', 1200, 630, 1)])
await close()
const taken = readdirSync(out)
findMissing(taken)
console.log(wrong.length ? [...new Set(wrong)].join('\n') : `${taken.length} pictures, ${names.length} of them drawn`)
process.exit(wrong.length ? 1 : 0)
