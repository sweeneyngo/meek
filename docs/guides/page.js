/* Puts the guides on the page, and the theme on all of it. */
document.querySelector('main').append(how(), map())
tell()

/* ---------- where you are ---------- */
const links = [...document.querySelectorAll('.top__nav a')]
const reading = new IntersectionObserver(
  (seen) => {
    const now = seen.find((entry) => entry.isIntersecting)
    if (now) links.forEach((link) => link.toggleAttribute('data-now', link.hash === `#${now.target.id}`))
  },
  { rootMargin: '-30% 0px -65% 0px' },
)
document.querySelectorAll('.guide').forEach((section) => reading.observe(section))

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

const kept = localStorage.getItem(KEPT)
picker.value = SCHEMES[kept] ? kept : 'signal'
picker.addEventListener('change', () => {
  localStorage.setItem(KEPT, picker.value)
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
