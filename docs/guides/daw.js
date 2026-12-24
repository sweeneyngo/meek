/* In your DAW: meek's settings in the words of other programs. Every name and number is made by the code of meek's own page. */
import { DAWS, PANELS, TRACKS } from './meek/daw.js'
import { settingsFrom } from './meek/desk.js'
import { KNOBS, KNOBS_OF, place, scaleOf, valueAt } from './meek/knobs.js'
import { response } from './meek/pictures.js'

const { desk: FOUND, tempo: TEMPO, words: SUNG } = RECIPE
/** The guides write a minus the way it is typed. */
const typed = (text) => text.replace('−', '-')

/* ---------- the style guide's knob ---------- */
/** A dot of the dial, `at` running from 0 to 1 over 270 degrees. */
function dotAt(at, radius) {
  const angle = ((270 * at - 225) * Math.PI) / 180
  const [x, y] = [Math.cos(angle), Math.sin(angle)].map((side) => Math.round(12 + radius * side))
  return `M${x} ${y}h2v2h-2z`
}
const RING = Array.from({ length: 19 }, (_, i) => i / 18)

/** A dial, with a blue dot outside it where `goal` is. */
function drawDial(box, at, goal = null) {
  const isLit = (tick) => tick <= at + 0.004
  const dots = {
    line: RING.filter((tick) => !isLit(tick)).map((tick) => dotAt(tick, 9)),
    you: RING.filter(isLit).map((tick) => dotAt(tick, 9)),
    ink: [1, 2, 3, 4, 5, 6].map((radius) => dotAt(at, radius)),
    original: goal === null ? [] : [dotAt(goal, 12)],
  }
  const paths = Object.entries(dots).map(([color, path]) => `<path d="${path.join('')}" fill="var(--${color})"/>`)
  box.innerHTML = `<svg viewBox="-1 -1 28 28" shape-rendering="crispEdges" aria-hidden="true">${paths.join('')}</svg>`
  return box
}

/** How far each key turns a knob, where 1 is all the way. */
const KEYS = {
  ArrowUp: 0.02,
  ArrowRight: 0.02,
  ArrowDown: -0.02,
  ArrowLeft: -0.02,
  PageUp: 0.1,
  PageDown: -0.1,
  End: 1,
  Home: -1,
}
/** Pixels of dragging from one end to the other. With Shift it takes four times as many. */
const TRAVEL = 220

/**
 * A knob to drag, or to turn with the arrow keys. `get` and `set` are its value, `said` puts one in words, and `goal`
 * is where meek had it: a double-click goes back there. `touched` is called when someone reaches for it. `of` is what it
 * belongs to, for those who can't see that.
 */
function knob({ name, of, scale, goal, said, get, set, touched = () => {} }) {
  let held = null
  const turn = (by) => set(valueAt(scale, clamp(place(scale, get()) + by, 0, 1)))
  function back() {
    set(goal)
    dial.focus({ preventScroll: true })
  }
  const dial = el('div', {
    class: 'mk-knob__dial',
    role: 'slider',
    tabindex: '0',
    'aria-label': `${name}, ${of}`,
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    onpointerdown: (event) => {
      if (event.button) return
      dial.setPointerCapture(event.pointerId)
      held = { x: event.clientX, y: event.clientY }
      touched()
    },
    onpointermove: (event) => {
      if (!held) return
      const moved = event.clientX - held.x - (event.clientY - held.y)
      held = { x: event.clientX, y: event.clientY }
      if (moved) turn(moved / (event.shiftKey ? 4 * TRAVEL : TRAVEL))
    },
    onpointerup: () => (held = null),
    onpointercancel: () => (held = null),
    onpointerenter: () => touched(),
    onfocus: () => touched(),
    ondblclick: back,
    onkeydown: (event) => {
      if (!KEYS[event.key]) return
      event.preventDefault()
      turn(KEYS[event.key])
    },
  })
  const label = span('mk-knob__label', name)
  const value = span('mk-knob__value')
  const way = `→ ${typed(said(goal))}`
  const home = el(
    'button',
    { type: 'button', class: 'is-original', 'aria-label': `${way}, ${name} as meek sets it`, onclick: back },
    way,
  )
  function draw() {
    const [at, to] = [get(), goal].map((one) => place(scale, one))
    const isAway = Math.abs(at - to) > 0.012
    drawDial(dial, at, isAway ? to : null)
    value.textContent = typed(said(get()))
    home.style.visibility = isAway ? '' : 'hidden'
    dial.setAttribute('aria-valuenow', String(Math.round(100 * at)))
    dial.setAttribute('aria-valuetext', value.textContent)
  }
  return { made: div('mk-knob', label, dial, value, home), draw }
}

/* ---------- what each unit does, in one picture ---------- */
const eqOf = (bands) => curveOf((hz) => response(bands, hz))
const middleOf = (band) => 1000 * 2 ** ((band - 11) / 3)
const powerOf = (levels) => 10 * Math.log10(levels.reduce((sum, db) => sum + 10 ** (db / 10), 0))

/** Your voice through an EQ, as loud as before: only its balance is of interest. */
function bent(bands) {
  const { you } = EARS.tone
  const after = you.map((db, band) => db + response(bands, middleOf(band)))
  const louder = powerOf(after) - powerOf(you)
  return after.map((db) => db - louder)
}
/** From the lowest to the highest line, with some room to turn the level. */
const LEVELS = [Math.min, Math.max].map((end, i) => end(...EARS.lines.map(({ original }) => original)) + [-4, 4][i])
/** What comes out of a compressor for what goes in, once it has settled. */
const squeezed = ({ threshold, ratio }, db) => (db > threshold ? threshold + (db - threshold) / ratio : db)
const reverbOf = ({ room }) => ({ v: { pre: 20, send: room.send, decay: room.decay, size: 60 } })
const delayOf = ({ delay }) => ({
  v: { send: delay.level, time: delay.ms, feedback: 100 * 10 ** (delay.feedback / 20) },
})

/** What a desk really does: a send that is all the way down is no reverb or delay at all. */
const inUse = (desk) => settingsFrom(() => desk, [])
/** What a filter of 6 dB an octave keeps, so many times past its corner, in dB. */
const cut = (times) => -10 * Math.log10(1 + times ** 2)
/** How loud a reverb is at a frequency, so long after a word. */
const ring = ({ send, decay, high_cut, low_cut }, seconds, hz) =>
  send - (60 * seconds) / decay + cut(hz / high_cut) + cut(low_cut / hz)

/** One word, and its reverb with time across and low to high upwards. On the right is how wide it is. */
function paintRoom(screen, desk) {
  const { room } = desk
  const [SECONDS, WORD, QUIET] = [1.6, 0.085, -50]
  const wide = Math.round(screen.h * 0.7)
  const long = screen.w - wide - 8
  const hzAt = (y) => 80 * (18000 / 80) ** (1 - (y + 0.5) / screen.h)
  const start = Math.round((WORD / SECONDS) * long)
  for (const seconds of [0.5, 1, 1.5]) screen.dots(start + Math.round((seconds / SECONDS) * long), 'line', 3)
  screen.box(0, 0, start, screen.h, 'ink', 0.55)
  const isOn = inUse(desk).room !== null
  for (let y = 0; y < screen.h; y++) {
    for (let x = start; isOn && x < long; x++) {
      const db = ring(room, ((x - start) / long) * SECONDS, hzAt(y))
      if (db > QUIET) screen.tone(x, y, 0.1 + 0.75 * (1 - db / QUIET), 'you')
    }
    // Where meek's own reverb gets as quiet.
    const end = ((ring(FOUND.room, 0, hzAt(y)) - QUIET) / 60) * FOUND.room.decay
    if (end > 0) screen.box(start + Math.round((end / SECONDS) * long), y, 2, 1, 'orig')
  }
  screen.dots(long + 4, 'line', 2)
  if (isOn) paintReach(screen, room.width, [screen.w - wide, 'you'])
  paintReach(screen, FOUND.room.width, [screen.w - wide, 'orig', 'outline'])
}
/** How far a reverb reaches to the sides, from the middle at the bottom outwards. */
function paintReach(screen, width, [left = 0, color = 'ink', how = 'filled'] = []) {
  const middle = (left + screen.w) / 2
  for (let y = 0; y < screen.h; y++) {
    const out = 1 + ((screen.h - y) / screen.h) * width * Math.min(middle - left - 2, screen.h)
    if (how === 'outline') for (const x of [middle - out - 1, middle + out]) screen.dot(x, y, color)
    else for (let x = Math.ceil(middle - out); x < middle + out; x++) screen.tone(x, y, 0.5, color)
  }
}
const PAINTS = {
  eq: (screen, { eq }) => paintBalance(screen, { yours: bent(eq), eq: eqOf(eq), want: eqOf(FOUND.eq) }),
  comp: (screen, { comp }) => {
    const out = SUNG.map((db) => squeezed(comp, db))
    paintWords(screen, {
      into: SUNG,
      out,
      gr: SUNG.map((db, i) => db - out[i]),
      threshold: comp.threshold,
      bend: (db) => squeezed(comp, db),
      list: SUNG.map((_, i) => i),
      floor: KNOBS.threshold.scale.lo - 4,
    })
  },
  room: paintRoom,
  delay: (screen, desk) =>
    paintTime(screen, {
      verbs: inUse(desk).room ? [reverbOf(desk)] : [],
      taps: inUse(desk).delay ? [delayOf(desk)] : [],
      orig: [reverbOf(FOUND), delayOf(FOUND)],
      bpm: TEMPO,
      solo: 'echo',
    }),
  level: (screen, { level }) => {
    const lines = EARS.lines.map(({ original, set }) => ({ original, yours: set + level - FOUND.level }))
    paintLevels(screen, 'level', lines, LEVELS)
  },
}
const [theirs, yours] = [(text) => span('is-original', text), (text) => span('is-you', text)]
/** What the pictures show. Blue is where meek had it, as at the knobs, and the original's voice where there is one. */
const SEEN = {
  eq: [
    theirs('the original'),
    ', ',
    yours('you'),
    ' through ',
    span('is-ink', 'the EQ'),
    '. ',
    theirs('Dashed'),
    ': as meek sets it',
  ],
  comp: [yours('your vocal'), ' as it comes out, and ', span('is-ink', 'what is taken off')],
  room: [
    'one word and its ',
    yours('reverb'),
    ', low to high, and how wide. ',
    theirs('Outlined'),
    ': as meek sets it',
  ],
  delay: ['one word and its ', yours('repeats'), ', over the reverb. ', theirs('Outlined'), ': as meek sets them'],
  level: ['every line of ', theirs('the original'), ' and of ', yours('you'), ', with the rest as meek sets it'],
}

/** What to know before typing a unit's settings in. */
const OWN_TRACK = 'On a track of its own, with none of the dry voice.'
const TIPS = {
  eq: () => 'Goes after what you already use on the vocal.',
  comp: () =>
    'Attack and release are the ones meek reckons with. Leave make-up off: the level already gives back what this takes away.',
  room: (mix) =>
    mix === 'reaper' ? `${OWN_TRACK} Room size has no seconds: turn it until a word rings about that long.` : OWN_TRACK,
  delay: (mix) =>
    ({
      reaper: `${OWN_TRACK} A new ReaDelay starts with a musical length of 4.00, which counts as well: set it to 0.`,
      plugins: `${OWN_TRACK} Pick its plainest mode, because meek’s repeats are exact copies.`,
      live: `${OWN_TRACK} Switch its time to ms, and its filter off.`,
    })[mix],
  level: () => 'The vocal track’s own fader. Volume moves go here too, as automation, and the sends follow them.',
}

/* ---------- the mixer, and one unit of it open ---------- */
/** The controls of a panel that differ between two desks, which is what a knob is called there. */
function followers(mix, unit, a, b) {
  const [now, then] = [a, b].map((desk) => PANELS[mix][unit](desk, 0).controls)
  return now.filter((control, i) => control.value !== then[i].value)
}
const saidOf = ({ value, rough }) => `${rough ? '≈ ' : ''}${typed(value)}`

function mixer() {
  let desk = FOUND
  let mix = DAWS[0].id
  let open = 'eq'
  let near = KNOBS_OF.eq[0]
  const follow = []
  const openers = []

  /** Something on a strip that opens a unit. */
  function opener(unit, cls, ...kids) {
    const made = el('button', { type: 'button', class: cls, onclick: () => (pick(unit), bringIn()) }, ...kids)
    openers.push({ made, unit })
    return made
  }
  /** A name or a value that follows the settings. */
  function following(cls, text) {
    const made = span(cls)
    follow.push(() => (made.textContent = text()))
    return made
  }
  const send = (unit) =>
    opener(
      unit,
      'strip__send',
      span('', `> ${UNITS[unit]}`),
      following('', () => saidOf(PANELS[mix][unit](desk, 0).controls[0])),
    )
  function fader(at, text) {
    const cap = el('i')
    follow.push(() => (cap.style.bottom = `${100 * at()}%`))
    return [el('span', { class: 'strip__fader', 'aria-hidden': 'true' }, cap), following('', text)]
  }
  const levelAt = (db) => place(KNOBS.level.scale, db)
  /** The vocal goes on the track with the fader, and sends to all the others. */
  const hasVocal = ({ units }) => units.includes('level')
  const sends = TRACKS.filter((track) => !hasVocal(track)).flatMap(({ units }) => units)
  /** A track from top to bottom, the way a mixer shows it: plug-ins, sends, fader. */
  const strip = (track) => {
    const { name, units } = track
    const plugins = units.filter((unit) => unit !== 'level')
    const isVocal = hasVocal(track)
    return el(
      'section',
      { class: `strip${isVocal ? ' strip--vocal' : ''}`, 'aria-label': name },
      el('h4', { class: 'mk-label' }, name.replace(' track', '')),
      div(
        'strip__slots',
        span('strip__own', isVocal ? 'your plug-ins' : 'from the send'),
        plugins.map((unit) =>
          opener(
            unit,
            'strip__slot',
            following('', () => PANELS[mix][unit](desk, 0).plugin),
          ),
        ),
      ),
      div('strip__sends', isVocal && sends.map(send)),
      isVocal
        ? opener(
            'level',
            'strip__level',
            aloud('volume '),
            ...fader(
              () => levelAt(desk.level),
              () => typed(KNOBS.level.show(desk.level)),
            ),
          )
        : div(
            'strip__level',
            ...fader(
              () => levelAt(0),
              () => '0.0 dB',
            ),
          ),
    )
  }

  /* the unit that is open: meek's knobs, and under them the same in the DAW */
  const canvas = picture('What the open unit does to your vocal', (screen) => PAINTS[open](screen, desk))
  const seen = el('p', { class: 'note' })
  const knobs = div('mk-knobs')
  const [name, plugin, maker] = [span('mk-pane__name'), span('mk-pane__name'), span('open__maker')]
  const controls = div('open__controls')
  const tip = el('p', { class: 'note' })
  const opened = div(
    'mk-pane',
    div('mk-pane__bar', span('mk-pane__title', name)),
    div('open__meek', div('open__picture', canvas, seen), knobs),
  )
  let turned = []

  function show() {
    const panel = PANELS[mix][open](desk, 0)
    turned.forEach(({ id, made, draw }) => {
      draw()
      made.classList.toggle('is-near', id === near)
    })
    follow.forEach((one) => one())
    plugin.textContent = panel.plugin
    maker.textContent = panel.maker
    const { get, set } = KNOBS[near]
    const scale = scaleOf(near, get(FOUND, 0))
    const at = place(scale, get(desk, 0))
    const names = followers(mix, open, desk, set(desk, valueAt(scale, at < 0.5 ? at + 0.3 : at - 0.3), 0)).map(
      (control) => control.name,
    )
    controls.replaceChildren(
      ...panel.controls.map((control) =>
        div(
          `control${names.includes(control.name) ? ' is-near' : ''}`,
          control.at === undefined ? span('control__dial') : drawDial(span('control__dial'), control.at),
          span('control__name', control.name),
          span('', saidOf(control)),
        ),
      ),
    )
    const rough = panel.controls.some((control) => control.rough)
    tip.replaceChildren(TIPS[open](mix), rough ? ' ≈ is not an exact match: start there and finish by ear.' : '')
    if (!names.length) tip.append(` ${panel.plugin} has no knob for ${KNOBS[near].name.toLowerCase()}.`)
    canvas.draw()
  }

  /** On a phone the unit opens under the tracks, which can be out of sight. */
  function bringIn() {
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
    opened.scrollIntoView({ block: 'nearest', behavior: isCalm ? 'auto' : 'smooth' })
  }

  function pick(unit) {
    open = unit
    near = KNOBS_OF[unit][0]
    openers.forEach((one) => press(one.made, one.unit === unit))
    name.textContent = `meek’s ${UNITS[unit]}`
    seen.replaceChildren(...SEEN[unit])
    turned = KNOBS_OF[unit].map((id) => {
      const { name: label, show: said, get, set } = KNOBS[id]
      const goal = get(FOUND, 0)
      const one = knob({
        name: label.toLowerCase(),
        of: `meek’s ${UNITS[unit]}`,
        scale: scaleOf(id, goal),
        goal,
        said,
        get: () => get(desk, 0),
        set: (value) => {
          desk = set(desk, value, 0)
          near = id
          show()
        },
        touched: () => {
          if (near === id) return
          near = id
          show()
        },
      })
      return { id, ...one }
    })
    knobs.replaceChildren(...turned.map(({ made }) => made))
    show()
  }

  const daws = words(
    'you mix in',
    DAWS.map(({ label }) => label),
    (label) => {
      mix = DAWS.find((daw) => daw.label === label).id
      show()
    },
  )
  const body = div(
    'mixer',
    div('strips', TRACKS.map(strip)),
    div('open', opened, div('mk-pane', div('mk-pane__bar', span('mk-pane__title', plugin), maker), controls, tip)),
  )
  pick('eq')
  daws.pick(DAWS[0].label)
  return [daws.row, body]
}

/* ---------- one sound, three numbers ---------- */
const withBell = (bw) => ({ ...FOUND, eq: [{ kind: 'bell', freq: 1000, gain: 9, bw }] })
const SAME = [
  {
    name: 'an EQ shelf',
    unit: 'eq',
    desk: () => ({ ...FOUND, eq: [{ kind: 'high shelf', freq: 1000, gain: 9, bw: 1 }] }),
    find: ({ name }) => /^(Bandwidth|Q)$/.test(name),
    text: 'meek’s are all as gentle as this',
  },
  {
    name: 'an EQ bell',
    unit: 'eq',
    desk: withBell,
    knob: { name: 'width', scale: { lo: 0.5, hi: 2, log: true }, goal: 1, said: (value) => `${value.toFixed(1)} oct` },
  },
  { name: 'fading repeats', unit: 'delay', id: 'feedback' },
  { name: 'a wide reverb', unit: 'room', id: 'width' },
].map((one) => {
  if (!one.id) return one
  const { name, scale, show: said, get, set } = KNOBS[one.id]
  return {
    ...one,
    desk: (value) => set(FOUND, value, 0),
    knob: { name: name.toLowerCase(), scale, goal: get(FOUND, 0), said },
  }
})

function paintSame(screen, unit, desk) {
  if (unit === 'eq') paintStamp(screen, { type: 'eq', on: true, curve: eqOf(desk.eq) })
  if (unit === 'delay') paintStamp(screen, { type: 'echo', on: true, ...delayOf(desk) })
  if (unit === 'room') paintReach(screen, desk.room.width)
}

/** One sound with a knob, and what each program calls it. */
function same({ name, unit, desk, find, text, knob: about }) {
  let value = about?.goal
  const canvas = picture(null, (screen) => paintSame(screen, unit, desk(value)))
  const said = DAWS.map(() => div('same__said'))
  const turning = about && knob({ ...about, of: name, get: () => value, set: (next) => ((value = next), show()) })
  function show() {
    turning?.draw()
    canvas.draw()
    DAWS.forEach(({ id }, i) => {
      const { plugin, maker, controls } = PANELS[id][unit](desk(value), 0)
      const other = about && valueAt(about.scale, place(about.scale, value) < 0.5 ? 1 : 0)
      const [control] = find ? controls.filter(find) : followers(id, unit, desk(value), desk(other))
      said[i].replaceChildren(
        span('is-dim', span('same__maker', `${maker}, `), control ? `${plugin} ${control.name}` : plugin),
        span('', control ? saidOf(control) : 'no such knob'),
      )
    })
  }
  show()
  return el(
    'li',
    null,
    div('same__name', span('', name), text && span('is-dim', text)),
    div('same__knob', turning?.made),
    div('same__picture', canvas),
    said,
  )
}

export const daw = () =>
  guide(
    { id: 'daw', name: 'In your DAW', jp: '翻訳', asks: 'What do I type into ReaComp?' },
    step(null, null, mixer()),
    step(
      null,
      'One sound, three numbers',
      div(
        'same',
        div(
          'same__head',
          DAWS.map(({ label }) => span('', label)),
        ),
        el('ul', null, SAME.map(same)),
      ),
    ),
    note(
      'These are the demo song’s settings. Turn the same knobs with sound in ',
      el('a', { href: '../' }, 'the demo'),
      '.',
    ),
  )
