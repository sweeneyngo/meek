/* Puts the guides on the page, and the theme on all of it. */
import { daw } from './daw.js'

document.querySelector('main').append(how(), ears(), daw(), trust(), map())
tell()

/* ---------- where you are ---------- */
const links = [...document.querySelectorAll('.top__nav a')]
const guides = [...document.querySelectorAll('.guide')]
/** Lights up the guide that fills most of what you see: the last one that starts in the upper third or above it. */
function showWhere() {
  const now = guides.findLast((guide) => guide.getBoundingClientRect().top < innerHeight / 3) ?? guides[0]
  links.forEach((link) => (link.ariaCurrent = link.hash === `#${now.id}` ? 'true' : null))
}
addEventListener('scroll', showWhere, { passive: true })
showWhere()

/* ---------- themes ---------- */
const KEPT = 'meek guides theme'
const picker = document.querySelector('.top select')
picker.append(...THEMES.map(([name]) => el('option', { value: name }, name)))

function wear(name) {
  look.scheme = name
  const { orig, onbar, ...colors } = colorsOf(look)
  const root = document.documentElement.style
  for (const [key, value] of Object.entries({ ...colors, original: orig, 'on-bar': onbar }))
    root.setProperty(`--${key}`, value)
  root.colorScheme = luma(colors.bg) < 0.18 ? 'dark' : 'light'
  repaint()
}

/** Some private windows keep nothing, and say so by throwing. */
function remembered(change) {
  try {
    if (change) localStorage.setItem(KEPT, change)
    return localStorage.getItem(KEPT)
  } catch {
    return change
  }
}
const kept = remembered()
picker.value = SCHEMES[kept] ? kept : 'signal'
picker.addEventListener('change', () => {
  remembered(picker.value)
  wear(picker.value)
})
wear(picker.value)

/* ---------- pictures follow the width, and the typefaces once they have loaded ---------- */
let width = 0
new ResizeObserver(() => {
  if (width === document.documentElement.clientWidth) return
  width = document.documentElement.clientWidth
  repaint()
}).observe(document.documentElement)
void document.fonts.ready.then(repaint)
