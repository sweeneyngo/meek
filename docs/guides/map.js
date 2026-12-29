/* Map of the code. The files and their uses are read from the source, and the words from map.txt (map.mjs). */
/** Which of the four parts of meek each place on the map belongs to, and how many stacks of files it gets. */
const PARTS_OF_MEEK = ['the page', 'your computer', 'core, in the browser', 'core']
const PLACES = CODE.places.map((place, i) => ({ ...place, part: [0, 0, 0, 1, 2, 3][i], stacks: [2, 6, 3, 1, 1, 3][i] }))
const FILES = Object.fromEntries(
  PLACES.flatMap(({ files, part }) => files.map((file) => [file.path, { ...file, ...CODE.files[file.path], part }])),
)
/** Pixels for each line of code. */
const TALL = 0.2
const LOWEST_BLOCK = 24
/** A name this long has no room for a number beside it, so the number goes under it. */
const LONG_NAME = 12
const TWO_ROWS = 44

const usedBy = (path) => Object.keys(FILES).filter((other) => FILES[other].uses.includes(path))

/* ---------- the way through the four parts, beside a list of steps ---------- */
const GAP = 24
const ROW = 24
const laneAt = (part) => GAP / 2 + GAP * part
/** One row of the drawing: some lines, and a stop on one of the lanes. */
function laneRow(lines, stop) {
  const wide = GAP * PARTS_OF_MEEK.length
  const drawn = [
    ...lines.map((path) => `<path d="${path}" fill="none" stroke-width="2"/>`),
    `<rect x="${laneAt(stop) - 5}" y="${ROW / 2 - 5}" width="10" height="10"/>`,
  ]
  return `<svg viewBox="0 0 ${wide} ${ROW}" width="${wide}" height="${ROW}" shape-rendering="crispEdges" aria-hidden="true">${drawn.join('')}</svg>`
}

/** The four parts by name, each at the top of its own lane. */
const laneNames = () =>
  div(
    'lanes',
    PARTS_OF_MEEK.map((name, part) => {
      const above = PARTS_OF_MEEK.slice(0, part).map((_, i) => `M${laneAt(i)} 0V${ROW}`)
      const row = div('lane')
      row.innerHTML = laneRow([...above, `M${laneAt(part)} ${ROW / 2}V${ROW}`], part)
      row.append(el('span', { style: `left: ${laneAt(part) + 12}px` }, name))
      return row
    }),
  )

/** From the step before to this one, and on to the next. On a narrow page a step is taller than a row, so it goes on. */
function rail(steps, i) {
  const [before, here] = [steps[i - 1], steps[i]].map((one) => one && laneAt(FILES[one.path].part))
  const goesOn = i < steps.length - 1
  const box = div('rail')
  const lines = [i > 0 && `M${before} 0V4H${here}V${ROW / 2}`, goesOn && `M${here} ${ROW / 2}V${ROW}`]
  box.innerHTML = laneRow(lines.filter(Boolean), FILES[steps[i].path].part)
  if (goesOn) box.append(el('i', { style: `margin-left: ${here - 1}px` }))
  return box
}

const stepList = (steps) =>
  el(
    'ol',
    { class: 'way' },
    steps.map(({ path, short, names, what }, i) =>
      el(
        'li',
        null,
        span('is-dim', String(i + 1)),
        rail(steps, i),
        toSource(path, short),
        span('is-dim', names.join(', ')),
        span('way__what', what),
      ),
    ),
  )

/* ---------- the map ---------- */
function drawMap(onPick) {
  const blocks = new Map()
  const tall = ({ path, short }) => Math.max(short.length < LONG_NAME ? LOWEST_BLOCK : TWO_ROWS, Math.round(FILES[path].lines * TALL))

  function block(file) {
    const button = el(
      'button',
      {
        type: 'button',
        class: 'file',
        style: `height: ${tall(file)}px`,
        title: `${file.path}, ${FILES[file.path].lines} lines`,
        onclick: () => onPick(file.path),
      },
      span('', file.short),
    )
    blocks.set(file.path, button)
    return button
  }

  /** Files from long to short, each on the stack that is lowest so far. */
  function stacksOf({ files, stacks }) {
    const piles = Array.from({ length: stacks }, () => ({ height: 0, files: [] }))
    const long = files.toSorted((a, b) => FILES[b.path].lines - FILES[a.path].lines)
    for (const file of long) {
      const lowest = piles.reduce((a, b) => (b.height < a.height ? b : a))
      lowest.files.push(file)
      lowest.height += tall(file) + 4
    }
    return piles.map((pile) => div('stack', pile.files.map(block)))
  }

  const place = (one) => {
    const lines = one.files.reduce((sum, { path }) => sum + FILES[path].lines, 0)
    return div(
      'place',
      el('h4', null, one.name.toLowerCase(), span('is-dim', lines.toLocaleString('en'))),
      div('stacks', stacksOf(one)),
    )
  }
  const [see, parts, knows, computer, browser, core] = PLACES.map(place)

  function clear() {
    for (const button of blocks.values()) {
      button.classList.remove('is-on', 'is-near', 'is-picked')
      button.querySelector('i')?.remove()
    }
  }
  return {
    drawn: div('map', see, knows, div('map__two', computer, browser), core, div('map__wide', parts)),
    /** Lights the files of some steps, each with its numbers. */
    light(steps) {
      clear()
      for (const path of new Set(steps.map((one) => one.path))) {
        const numbers = steps.flatMap((one, i) => (one.path === path ? [i + 1] : []))
        blocks.get(path).classList.add('is-on')
        blocks.get(path).append(el('i', null, numbers.join(' ')))
      }
    },
    /** Shows one file among those it uses and those that use it. */
    pick(path) {
      clear()
      blocks.get(path).classList.add('is-picked')
      for (const near of [...FILES[path].uses, ...usedBy(path)]) blocks.get(near).classList.add('is-near')
    },
  }
}

const map = () => {
  const told = el('div', { class: 'told', tabindex: '-1' })
  const spoken = el('p', { class: 'aloud', role: 'status' })
  const { drawn, light, pick } = drawMap(showFile)
  const happens = words(
    'what happens when you',
    CODE.happens.map(({ name }) => name),
    (name) => showSteps(CODE.happens, name),
  )
  const change = words(
    'where to change',
    CODE.change.map(({ name }) => name),
    (name) => showSteps(CODE.change, name),
  )

  function showSteps(lists, name) {
    ;(lists === CODE.happens ? change : happens).clear()
    const { steps, then } = lists.find((one) => one.name === name)
    light(steps)
    spoken.textContent = `${steps.length} steps in ${new Set(steps.map(({ path }) => path)).size} files`
    told.replaceChildren(laneNames(), stepList(steps), ...then.map((text) => note(text)))
  }

  function showFile(path) {
    happens.clear()
    change.clear()
    pick(path)
    const { short, about, lines, uses, test } = FILES[path]
    spoken.textContent = `${short}: ${about}`
    const fromBelow = told.contains(document.activeElement)
    const others = (paths) =>
      paths.length === 0
        ? 'nothing here'
        : paths.map((one, i) => [
            i > 0 && ', ',
            el('button', { type: 'button', class: 'other', onclick: () => showFile(one) }, FILES[one].short),
          ])
    told.replaceChildren(
      facts(
        ['file', toSource(path, path)],
        ['does', `${about}, in ${lines} lines`],
        ['uses', ...others(uses)],
        ['used by', ...others(usedBy(path))],
        ...(test ? [['tested in', toSource(test, test.split('/').at(-1))]] : []),
      ),
    )
    // The name that was pressed below the map is gone now. On a narrow page all this is above the map.
    if (fromBelow) told.focus({ preventScroll: true })
    told.scrollIntoView({ block: 'nearest' })
  }

  const uses = Object.values(FILES).reduce((sum, file) => sum + file.uses.length, 0)
  const body = guide(
    { id: 'map', name: 'Map of the code', jp: '地図', asks: 'Where do I change this?' },
    step(
      null,
      null,
      happens.row,
      change.row,
      drawn,
      note('A block is as tall as its file is long. The numbers are lines of code. Press any file.'),
      told,
      spoken,
    ),
    note(
      `Read from the source: ${Object.keys(FILES).length} files and the ${uses} ways they use each other. When a file moves or a step is gone, GitHub’s check fails until `,
      toSource('tests/contracts/map.txt', 'the words'),
      ' are right again.',
    ),
  )
  happens.pick('turn a knob')
  return body
}
