/* Pictures that more than one guide draws. */

/** Sound over time, low notes at the bottom. `color` may depend on where the dot is. */
function paintSound(screen, sound, color) {
  sound.levels ??= Uint8Array.from(sound.dots, (digit) => parseInt(digit, 16))
  const colorAt = typeof color === 'function' ? color : () => color
  for (let y = 0; y < screen.h; y++) {
    const row = Math.floor((y / screen.h) * sound.rows) * sound.columns
    for (let x = 0; x < screen.w; x++) {
      const level = sound.levels[row + Math.floor((x / screen.w) * sound.columns)] / 15
      if (level > 0.14) screen.tone(x, y, level ** 1.5 * 1.1, colorAt(x, y))
    }
  }
}

function paintFrame(screen, [left, top, right, bottom], color) {
  screen.box(left, top, right - left, 1, color)
  screen.box(left, bottom - 1, right - left, 1, color)
  screen.box(left, top, 1, bottom - top, color)
  screen.box(right - 1, top, 1, bottom - top, color)
}

/** Where the sound of a set is, as a line across its pictures. */
function paintPlace(screen, set) {
  const at = place(set)
  if (at !== null) screen.box(Math.round(at * screen.w), 0, 1, screen.h, 'ink')
}

/** A unit as the style guide draws it, at the size of a stamp. Empty when the settings don't use it. */
function paintUnit(screen, unit, { settings, curve, taken = [] }) {
  const { room, delay, level } = settings
  const blocks = {
    eq: () => ({ type: 'eq', curve }),
    comp: () => ({ type: 'comp' }),
    room: () => ({ type: 'verb', v: { pre: 20, send: room.send, decay: room.decay, size: 60 } }),
    delay: () => ({
      type: 'echo',
      v: { send: delay.level, time: delay.ms, feedback: 100 * 10 ** (delay.feedback / 20) },
    }),
    level: () => ({ type: 'out', v: { level } }),
  }
  const used = unit === 'level' || (settings[unit] && settings[unit].length !== 0)
  if (used) paintStamp(screen, { ...blocks[unit](), on: true }, { gr: taken.map((db) => -db) })
}

/* ---------- both voices in one picture ---------- */
/** The value that this share of a list stays under, as core counts it. */
function share(list, part) {
  const sorted = list.toSorted((a, b) => a - b)
  const at = part * (sorted.length - 1)
  return lerp(sorted[Math.floor(at)], sorted[Math.ceil(at)], at % 1)
}

const middleOf = (list) => share(list, 0.5)

/**
 * How far both voices are over the music, line by line. On the right is what counts: for `level` the original's middle
 * line, and yours as far from it as your lines are from the original's in the middle. For `swing` it is how far they
 * spread. The picture shows at least `range`, so that it keeps still while yours moves a little.
 */
function paintLevels(screen, name, lines, range = []) {
  const seen = [...range, ...lines.flatMap(({ original, yours }) => [original, yours])]
  const [top, bottom] = [Math.max(...seen) + 1, Math.min(...seen) - 1]
  const y = (db) => Math.round(((top - db) / (top - bottom)) * (screen.h - 3))
  const slot = (screen.w - 40) / lines.length
  lines.forEach(({ original, yours }, i) => {
    const [from, wide] = [Math.round(i * slot) + 2, Math.round(slot) - 4]
    const [a, b, square] = [y(original), y(yours), clamp(wide - 6, 3, 8)]
    const middle = from + (wide >> 1)
    screen.box(middle, Math.min(a, b), 2, Math.abs(a - b), 'line')
    screen.box(middle + 1 - (square >> 1), b - 2, square, 6, 'you')
    screen.box(from, a, wide, 2, 'orig')
  })
  const middle = middleOf(lines.map(({ original }) => original))
  const away = middleOf(lines.map(({ original, yours }) => yours - original))
  for (const [voice, color, x, counts] of [
    ['original', 'orig', screen.w - 28, middle],
    ['yours', 'you', screen.w - 14, middle + away],
  ]) {
    if (name === 'level') {
      for (let dot = 0; dot < screen.w; dot += 4) screen.box(dot, y(counts), 2, 1, color)
      screen.box(x, y(counts) - 2, 10, 6, color)
      continue
    }
    const levels = lines.map((one) => one[voice])
    const [low, high] = [share(levels, 0.1), share(levels, 0.9)].map(y)
    screen.box(x, high, 8, low - high + 1, color, 0.5)
    screen.box(x, high, 8, 2, color)
    screen.box(x, low, 8, 2, color)
  }
}

/** Something for every point of a curve over frequency. */
const curveOf = (at) => Array.from({ length: N }, (_, i) => at(fOf(i / (N - 1))))
/** Where a frequency is among core's 24 bands. */
const bandOf = (hz) => clamp(11 + 3 * Math.log2(hz / 1000), 0, 23)

/** Both voices from low to high, with an EQ over them, and `want` as the one to get to. `yours` has core's 24 bands. */
function paintBalance(screen, { yours, eq, want }) {
  const { original, floor } = EARS.tone
  const lift = 10 - Math.max(...original)
  const points = (bands) =>
    curveOf((hz) => {
      const at = bandOf(hz)
      return lift + lerp(bands[Math.floor(at)], bands[Math.ceil(at)], at % 1)
    })
  paintTone(screen, { yours: points(yours), orig: points(original), eq, want })
  // Under the floor it is the singer who sounds different, not the mix.
  const start = Math.round(xOf(floor) * screen.w)
  for (let y = 0; y < screen.h; y++) for (let x = 0; x < start; x++) if ((x + y) % 2) screen.dot(x, y, 'bg')
  screen.box(start, 0, 1, screen.h, 'ink')
}
