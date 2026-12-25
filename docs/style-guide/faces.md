# Faces

<img src="https://ifuxyl.dev/meek/pictures/faces.png" width="740" alt="All 12 pairs, each on the same small pane with a title and four readings">

A pair is one face for titles and one for text. The first pair, `pixel`, is the one meek opens with. The other eleven can be picked with `f`, or typed: `font terminal`. Titles and text can also be set one by one: `titles tiny5`, `text b612`.

| Pair | Titles | Text | Feel |
|---|---|---|---|
| `pixel` | Silkscreen, 16px | DotGothic16, 16px | chunky titles, dot-matrix text |
| `terminal` | VT323, 20px | VT323, 20px | an old terminal |
| `cockpit` | B612, 14px 700 | B612, 14px | drawn for airliner screens |
| `scanline` | Workbench, 16px | DotGothic16, 16px | titles with gaps, like a tube |
| `arcade` | Press Start 2P, 12px | VT323, 20px | 8-bit titles |
| `poster` | Big Shoulders, 19px 800 | DotGothic16, 16px | tall, heavy titles |
| `narrow` | Saira Extra Condensed, 20px 700 | M PLUS 1 Code, 15px | condensed titles, clean text |
| `score` | Jersey 15, 20px | Jersey 15, 19px | heavy, like a scoreboard |
| `modern` | Geist Pixel, 16px | Geist Mono, 13px | thin pixel titles, plain text |
| `square` | Kode Mono, 14px 700 | Kode Mono, 13px | square corners |
| `sharp` | Martian Mono, 12px 700 | Martian Mono, 11.5px | small and sharp |
| `code` | JetBrains Mono, 13px 700 | JetBrains Mono, 13px | what a code editor uses |

All of them are on Google Fonts. Japanese words fall back to DotGothic16, except in M PLUS 1 Code, which has its own.

## What a face has to pass

1. `-24.6 dB  4:1  1/64  3.20 kHz` can be read at a glance at its size. Look at the point, the colon and the minus.
2. `0 8 B` and `1 l I` are told apart.
3. Its digits are all the same width.
4. A pixel face is set at a whole multiple of its own grid, so no dot is blurred.
5. A title face still reads in capitals at 20px of line height, on `bar`.

## Tried and left out

| Face | Why |
|---|---|
| Doto | the decimal point and the colon almost vanish |
| Bitcount, Sixtyfour | too wide for a row of readings |
| Pixelify Sans | too playful |
| Micro 5 | untidy at small sizes |
| B612 Mono | wide gaps around the point and the colon, so B612 itself is used |
| Handjet, for text | its 0 looks like an 8, so it is only offered for titles |
| Workbench, for text | the gaps in its strokes tire the eye, so it is only offered for titles |

## Changing it

Add a face to `FACES` and a pair to `PAIRS` in `prototype/look.js`. To use a pair, wrap the screen in `Look` and name it.
