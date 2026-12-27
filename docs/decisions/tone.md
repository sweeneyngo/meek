# How much of another singer's tone does the EQ take on?

Decided on 26 December 2026, by numbers alone. Nobody has listened yet.

**Pick:** 0.4 of it. meek says how much it leaves, and doesn't count that as something to do.

In a cover, another singer stands where the original's stood. Two voices differ by about 4 dB, a third of an octave at a time, and most mixes turn less than that. In one song nobody can hear which part is the voice and which is the mix.

## Options

| How much of the difference | What speaks for it | What speaks against it |
|---|---|---|
| **All of it,** as until now | right if both singers are the same | takes a cover's voice further off than no EQ does |
| **None** | the best on a good, plain vocal | leaves a dull one dull |
| **0.4 of it,** smoothed over an octave and a third | a little better than none over thirty covers, and far better on a dull vocal | takes a good, plain vocal 0.8 dB further off than none, and mends about half of what a dull microphone took |
| **A share that grows with the difference,** so that at most 4 dB are left | should help the dull ones most | ended further off in every group that was tried, also in the dull one |

0.4 was picked.

## Why

**It helps most where help is needed, and does the least harm of those that help.** It does do some: in ten covers with a plain microphone and a gentle mix no EQ was the better one. Nobody can hear in one song which case it is. [Another singer](../guides/trust.md#another-singer) has the numbers for the first three, from pairs of real singers with a known mix.

**What is left has to be said.** Otherwise the block would be off for ever, and somebody would chase a band that is only their voice. So the EQ has a word for it, `set`, and a sentence that says how far off the tone still is. meek can't tell a dull microphone from a dark voice, and that sentence says so.

**The number may move.** It rests on 40 short recordings and on what one paper says about how much mixers turn. `SHARE` in [tone.rs](../../crates/core/src/tone.rs) is the only place to change it.
