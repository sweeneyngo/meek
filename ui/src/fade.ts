/** Long enough to hide the change, short enough to follow a hand on a knob. */
const FADE = 0.03
const SOON = 0.01

/** Ends a part at a moment on the audio clock. */
type End = (at: number) => void
type Part = { out: GainNode; end: End }

/**
 * Plays one part at a time and fades from each to the next, so that together they are always as loud as one.
 * A part that comes during a fade waits for it to end, and gives its place to any that comes meanwhile.
 */
export function relay(c: BaseAudioContext): (plug: (out: GainNode) => End) => void {
  let last: Part | null = null
  /** When `last` starts to be heard. */
  let at = -Infinity

  function fade({ out }: Part, from: number, into: number) {
    out.gain.setValueAtTime(from, at)
    out.gain.linearRampToValueAtTime(into, at + FADE)
  }

  function follow(old: Part, next: Part) {
    const soon = c.currentTime + SOON
    if (at > soon) {
      old.out.gain.cancelScheduledValues(0)
      old.end(at)
    } else {
      at = Math.max(soon, at + FADE)
      fade(old, 1, 0)
      old.end(at + FADE)
    }
    fade(next, 0, 1)
  }

  return (plug) => {
    const out = new GainNode(c, { gain: last ? 0 : 1 })
    const next = { out, end: plug(out) }
    if (last) follow(last, next)
    last = next
  }
}
