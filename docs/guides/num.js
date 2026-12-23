/* What look.js and paint.js use from the prototype's model. The guides draw real numbers, so they need no more of it. */
const clamp = (x, low, high) => Math.max(low, Math.min(high, x))
const lerp = (a, b, k) => a + (b - a) * k
/** A curve over frequency has this many points, from 40 Hz to 18 kHz. */
const N = 72
const xOf = (freq) => Math.log(freq / 40) / Math.log(450)
const fOf = (x) => 40 * 450 ** x
const eqCurve = (block) => block.curve
