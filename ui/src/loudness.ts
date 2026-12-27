/** How loud a sound is to an ear, in LUFS, as every loudness meter counts it. The page needs it to set two of them beside each other. */
type Sound = Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'>

/** The two filters that every meter puts in front of its numbers, for 48 kHz: `b0 b1 b2 a1 a2`. Core has the same in `dsp.rs`, and a test holds the two together. */
export const SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585] as const
export const CUT = [1, -2, 1, -1.99004745483398, 0.99007225036621] as const
/** 0.4 seconds, which is what a meter listens to at a time. */
const MOMENT = 19200
/** So many of them, evenly over the song, are enough to compare two that have the same music in them. More would hold up the page. */
const MOMENTS = 60
const SILENT = -70
const REST = 10

const lufs = (power: number) => -0.691 + 10 * Math.log10(power)
const mean = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0) / all.length

/** The power of one side of a moment, as an ear takes it, and its highest peak. */
function heardIn(sides: readonly Float32Array[], from: number, to: number): { power: number; peak: number } {
  const [b0, b1, b2, a1, a2] = SHELF
  const [c0, c1, c2, d1, d2] = CUT
  let [s1, s2, t1, t2, sum, peak] = [0, 0, 0, 0, 0, 0]
  for (let i = from; i < to; i++) {
    let x = 0
    for (const side of sides) x += side[i] ?? 0
    peak = Math.max(peak, Math.abs(x))
    const bright = b0 * x + s1
    s1 = b1 * x - a1 * bright + s2
    s2 = b2 * x - a2 * bright
    const y = c0 * bright + t1
    t1 = c1 * bright - d1 * y + t2
    t2 = c2 * bright - d2 * y
    sum += y * y
  }
  return { power: sum / (to - from), peak }
}

/** Sounds that play at the same time, as one: how loud they are and how high they peak. What rests in them doesn't count, as with a meter. */
export function loudnessOf(sounds: readonly Sound[]): { loudness: number; peak: number } {
  const length = Math.max(0, ...sounds.map((one) => one.length))
  const count = Math.min(MOMENTS, Math.floor(length / MOMENT))
  // One side alone is heard on both.
  const sidesOf = (c: number) => sounds.map((one) => one.getChannelData(Math.min(c, one.numberOfChannels - 1)))
  const [left, right] = [sidesOf(0), sidesOf(1)]
  const moments = Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * (length - MOMENT)) / Math.max(1, count - 1))
    const [a, b] = [heardIn(left, from, from + MOMENT), heardIn(right, from, from + MOMENT)]
    return { power: a.power + b.power, peak: Math.max(a.peak, b.peak) }
  })
  const powers = moments.map(({ power }) => power).filter((power) => lufs(power) > SILENT)
  const sung = powers.filter((power) => lufs(power) > lufs(mean(powers)) - REST)
  return { loudness: sung.length > 0 ? lufs(mean(sung)) : -Infinity, peak: Math.max(0, ...moments.map(({ peak }) => peak)) }
}
