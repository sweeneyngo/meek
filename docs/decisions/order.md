# What comes first?

Historical v0 priorities. [AA v1](aa.md) supersedes this order.

Decided on 23 December 2026.

**Pick:** after the new look comes your own chain. Using meek without installing it comes after that.

```mermaid
flowchart LR
  subgraph now ["now, side by side"]
    shop[how we work]
    look[the new look]
    ears[right on real songs]
  end
  look --> chain[your own chain]
  chain --> door[no install]
  door --> songs[song after song]
```

## Options

| After the look | What speaks for it | What speaks against it |
|---|---|---|
| **Your own chain:** add a second compressor, a parallel lane or an amp, lock what you like, and meek sets the rest | The new look is drawn around adding blocks. It also brings settings for each part of a song, which is what meek misses most. | Until it is done, people have to build meek with Rust and pnpm to use their own songs. |
| **No install:** open a link, drop your files, press match | More people can try it sooner. | Adding blocks would have to wait. |

Your own chain was picked.

## Why

**The new look comes first,** because everything after it is drawn in it. Your own chain, built into the old page, would have to be built twice.

**Your own chain comes next,** because that is where meek falls short. [How far to trust it](../guides/trust.md) mixes one singer in ten ways and has meek match each one. All ten start about 14 dB off, and at 0 dB nothing would be left to tell them apart. On the day of this decision:

| The original has | How far off meek ended |
|---|---|
| other tools, but the same all the way through: two compressors, parallel compression, more EQs, an amp | 2.3 to 2.9 dB, about as close as a textbook mix |
| something in only one part: a wet or doubled chorus, a phone voice, an echo on last words | 3.4 to 10.1 dB |

So settings for each part of a song are built first there, before more kinds of blocks.

The first three run side by side, because they touch different code. The [milestones](https://github.com/sweeneyngo/meek/milestones?direction=asc&sort=title&state=open) are in this order, each with what has to be true before it is done.
