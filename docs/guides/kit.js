/* Small tools that every guide uses. */

/* ---------- elements ---------- */
const el = (tag, props, ...kids) => {
  const made = document.createElement(tag)
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue
    if (name.startsWith('on')) made.addEventListener(name.slice(2), value)
    else made.setAttribute(name, value === true ? '' : value)
  }
  made.append(...kids.flat(9).filter((kid) => kid != null && kid !== false))
  return made
}
const div = (cls, ...kids) => el('div', { class: cls }, ...kids)
const span = (cls, ...kids) => el('span', { class: cls }, ...kids)
const note = (...kids) => el('p', { class: 'note' }, ...kids)
const press = (button, on) => button.setAttribute('aria-pressed', String(on))
const SOURCE = 'https://github.com/sweeneyngo/meek/blob/master/'
/** A link to one of meek's files. */
const toSource = (path, text) => el('a', { href: SOURCE + path }, text, span('is-dim', ' →'))
/** Words only a screen reader says. */
const aloud = (...kids) => span('aloud', ...kids)

/** One guide: a pane with its name, the question it answers, and its steps. */
const guide = ({ id, name, jp, asks }, ...steps) =>
  el(
    'section',
    { id, class: 'guide', 'aria-labelledby': `${id}-name` },
    el('h2', { id: `${id}-name` }, name, span('mk-jp', jp)),
    el('p', { class: 'is-dim' }, asks),
    ...steps,
  )
const step = (number, title, ...body) =>
  el('section', { class: 'step' }, el('h3', null, number && el('b', null, number), title), ...body)
/** Facts in two columns: a dim word, and what there is to say about it. */
const facts = (...rows) =>
  el(
    'dl',
    { class: 'facts' },
    rows.map(([name, ...text]) => [el('dt', null, name), el('dd', null, ...text)]),
  )
const pane = (title, ...body) =>
  div('mk-pane', div('mk-pane__bar', span('mk-pane__title', span('mk-pane__name', title))), ...body)

/** Buttons in a row, with a word in front that says what they are for. */
const wordRow = (label, ...buttons) =>
  el('div', { class: 'mk-words', role: 'group', 'aria-label': label }, span('mk-words__label', label), buttons)

/** Words to pick one of. `show` is called with the one picked, and `clear` puts them all out. */
function words(label, names, show) {
  const buttons = names.map((name) =>
    el('button', { type: 'button', 'aria-pressed': 'false', onclick: () => pick(name) }, name),
  )
  const light = (name) => buttons.forEach((button, i) => press(button, names[i] === name))
  function pick(name) {
    light(name)
    show(name)
  }
  return { row: wordRow(label, buttons), pick, clear: () => light(null) }
}

/* ---------- pictures made of dots, painted again when the theme or the width changes ---------- */
const look = { scheme: 'signal', dither: 'bayer', cell: 2 }
const pictures = []
const repaint = () => pictures.forEach((paint) => paint())

/** A picture that shows where the sound of a set is gets painted again as that moves. */
function picture(label, paint, { shows = null } = {}) {
  const canvas = el('canvas', label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' })
  const draw = () => {
    if (!canvas.clientWidth) return
    const screen = new Screen(canvas, look)
    paint(screen)
    screen.show()
  }
  pictures.push(draw)
  let was = null
  onSound(() => {
    const now = shows && place(shows)
    if (now === was) return
    was = now
    draw()
  })
  return Object.assign(canvas, { draw })
}

/* ---------- sound: one clip at a time, and going from one to another of its set keeps the place ---------- */
const clips = new Map()
const listeners = []
let context = null
let heard = null
let asked = 0
const onSound = (listener) => listeners.push(listener)
function tell() {
  document.body.classList.toggle('is-waiting', heard?.isWaiting === true)
  listeners.forEach((listener) => listener())
}
/** Puts a line at the foot of the page, or takes it away. */
const say = (text) => (document.querySelector('.foot').textContent = text)
/** The name of the clip that plays from a set, or null. */
const playing = (set) => (heard?.set === set ? heard.name : null)
/** How far into its set's clips the sound is, from 0 to 1, or null. */
function place(set) {
  if (heard?.set !== set || !heard.sources) return null
  return (Math.max(0, context.currentTime - heard.from) / heard.seconds) % 1
}

async function fetchClip(name) {
  const answer = await fetch(`sound/${name}.mp3`)
  if (!answer.ok) throw new Error(`no sound called ${name}`)
  return context.decodeAudioData(await answer.arrayBuffer())
}
function clipOf(name) {
  if (!clips.has(name)) clips.set(name, fetchClip(name))
  return clips.get(name)
}

function letGo(old) {
  if (!old?.sources) return
  old.sources[0].onended = null
  old.gain.gain.setTargetAtTime(0, context.currentTime, 0.01)
  old.sources.forEach((source) => source.stop(context.currentTime + 0.1))
}

function hush() {
  asked += 1
  letGo(heard)
  heard = null
  tell()
}

/**
 * Plays something from a set. `again` goes round and round, for comparing. It can be made of several `clips` at once.
 * `wire` puts something between them and your ears: it gets their sum, and a way to play a buffer in step with them.
 * `as` says what it is played as: the one before goes on until this one has loaded, unless it was something else.
 */
async function hear(set, name, { again = false, clips: names = [name], wire = (sum) => sum, as = null } = {}) {
  const mine = ++asked
  const before = heard
  heard = { ...(before?.set === set ? before : {}), set, name, as, isWaiting: true }
  // The one before may end while this one loads. That must not stop this one.
  if (before?.sources) before.sources[0].onended = null
  if (before?.set !== set || before.as !== as) letGo(before)
  say('')
  follow(mine)
  try {
    context ??= new AudioContext()
    const [buffers] = await Promise.all([Promise.all(names.map(clipOf)), context.resume()])
    if (mine !== asked) return
    const seconds = buffers[0].duration
    const at = (place(set) ?? 0) * seconds
    const soon = context.currentTime + 0.01
    const sources = []
    function play(buffer, to) {
      const source = new AudioBufferSourceNode(context, { buffer, loop: again })
      source.connect(to)
      source.start(soon, at)
      sources.push(source)
    }
    const [sum, gain] = [new GainNode(context), new GainNode(context, { gain: 0 })]
    buffers.forEach((buffer) => play(buffer, sum))
    wire(sum, play).connect(gain).connect(context.destination)
    gain.gain.setTargetAtTime(1, soon, 0.01)
    sources[0].onended = hush
    letGo(heard)
    heard = { set, name, as, sources, gain, seconds, from: soon - at }
  } catch {
    names.forEach((one) => clips.delete(one))
    if (mine !== asked) return
    hush()
    say('! The sound did not start. Press it once more.')
  }
}

function follow(mine) {
  if (mine !== asked) return
  tell()
  requestAnimationFrame(() => follow(mine))
}
