# Themes

<img src="https://ifuxyl.dev/meek/pictures/themes.png" width="740" alt="All 18 themes, each on the same small pane with a block and a knob">

A theme is five colors: screen, text, you, original and frames. It fits on one line, and that line can be typed, copied and sent to someone.

```
theme #0e0c0c #f1ece6 #ff4a14 #38b6e8 #f0420d
```

The other four are worked out from those five: `low` is 6 % of the way from screen to text. `line` is up to 45 % of the way from screen to frames. `dim` is 66 % of the way from screen to text, or further until it can be read on `low`. `on-bar` is screen or text, whichever reads better on the frames. Leave out the fifth color and the frames take the color of `you`.

| Theme | Mood | Screen, text, you, original, frames |
|---|---|---|
| `signal` | warm black, hot red, cold blue | `#0e0c0c` `#f1ece6` `#ff4a14` `#38b6e8` `#f0420d` |
| `darkroom` | everything under a red lamp | `#140405` `#ff9c8c` `#fff0dc` `#e8483a` `#e8483a` |
| `sodium` | a street lamp at night | `#100a02` `#ffe9bf` `#ffa51f` `#6e9dff` `#f59a14` |
| `rust` | cream and oxide | `#1a0e09` `#f6e6cf` `#ff8a4c` `#84cdbc` `#d9692f` |
| `amber` | one amber tube | `#0b0703` `#ffb54a` `#fff3df` `#e0702a` `#c98832` |
| `phosphor` | one green tube | `#040d07` `#7cf5a2` `#ffc34a` `#62c6f0` `#55ab74` |
| `ice` | cold glass, yellow marks | `#060b0d` `#c9f0f5` `#ffd93b` `#58b4ff` `#82aab1` |
| `cobalt` | blue frames, orange voice | `#060a1c` `#e4eaff` `#ff7a45` `#8fbaff` `#4c7bff` |
| `blue` | a blue screen | `#0a1966` `#f0f3ff` `#ffe24d` `#7acbff` `#aeb8f2` |
| `violet` | pink voice, violet frames | `#0f0818` `#f0e6ff` `#ff6fa8` `#9db0ff` `#b06bff` |
| `dusk` | soft plum and coral | `#15111c` `#f5eae6` `#ff8577` `#84c5e6` `#c58cd9` |
| `acid` | black and lime | `#0a0d04` `#f0f6dc` `#c8ff2e` `#a3a0ff` `#b4f01e` |
| `cga` | four colors, 1981 | `#000000` `#ffffff` `#ff55ff` `#55ffff` `#ff55ff` |
| `bone` | one ink, one red | `#0b0b0a` `#e9e4d4` `#ff5a3c` `#93b4c4` `#a6a294` |
| `moss` | field radio | `#0c100a` `#e6ecd8` `#f5c542` `#74b4cc` `#8db356` |
| `day` | the first one, lights on | `#f1ede4` `#171210` `#be2705` `#0b4f80` `#be2705` |
| `paper` | a printed manual | `#e7e1d0` `#15130e` `#a8230e` `#164a6b` `#15130e` |
| `lcd` | a pocket calculator | `#b7c2a0` `#141a10` `#841c0c` `#142f60` `#2a3322` |

They live in `prototype/look.js`. In the prototype, press `t` to try them.

## What a theme has to pass

- `ink`, `dim`, `you` and `original` reach 4.5:1 on `bg` and on `low`.
- `bg` reaches 4.5:1 on `you`, `ink` and `dim`. `on-bar` reaches it on `bar`, and `ink` on `line`.
- `bar` reaches 3:1 on `bg`.
- `you` and `original` can't be mixed up: at least 0.12 apart in OKLab, and one at least 1.2 times as light as the other, so they also differ in gray.
- `node docs/style-guide/prototype/check.mjs` checks all of this for every theme.

## Adding one

Add one line to `THEMES` in `prototype/look.js`: a name of one word, a few words of mood, and the colors. Run the check. Then open the six layouts in it, and look at the pictures first: that is where a weak `original` shows.
