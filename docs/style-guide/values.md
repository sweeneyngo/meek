# Values

The same values are in [`tokens.json`](tokens.json), for all 18 themes. In CSS each one is a variable: `--ink`, `--space-8`, `--control`.

## Colors

| Name | In `signal` | For |
|---|---|---|
| `bg` | `#0e0c0c` | The screen itself, and the inside of every pane, block and menu. Also the text color on `ink`, `you` and `dim` grounds. |
| `low` | `#1b1716` | One step up from `bg`, for a header inside a list, such as the top of a suggestion. Never for a whole pane. |
| `line` | `#74260f` | Quiet lines: pane edges, rules, the unlit dots of a knob, grid dots in pictures, the frame of a block that is off. It never carries meaning alone and is never text. |
| `dim` | `#a79f99` | Second-rank text on `bg` and `low`: labels, units, choices not in use, explanations. As a ground, only behind the key in a key hint. |
| `ink` | `#f1ece6` | Text on `bg` and `low`. As a solid ground with `bg` text, or as a 2px outline, it means chosen. White lines in pictures are the block itself. |
| `you` | `#ff4a14` | The person: their vocal, their readings, the lit dots of a knob, what a suggestion would replace. Text on `bg` and `low`. As a ground with `bg` text, the one main action on the screen. |
| `original` | `#38b6e8` | The original singer, and where meek would set a control to get there: target marks, target numbers, the line in every picture. Text on `bg` and `low`. |
| `bar` | `#f0420d` | The machine: title bars, block frames, the heavy top edge of a menu. A ground for `on-bar` text, never text. |
| `on-bar` | `#0e0c0c` | Text and icons on `bar`. |

## Space

| Name | Value | For |
|---|---|---|
| `space-4` | 4px | Inside small things: beside a value, around a lane. |
| `space-6` | 6px | Between knobs, and between a label and its choices. |
| `space-8` | 8px | Between panes, and the width of the edge you drag to resize them. |
| `space-10` | 10px | Inside a pane, and between cards in a grid. |
| `space-12` | 12px | The left and right edge of the screen, and between a picture and what stands beside it. |
| `space-16` | 16px | Between groups in the header. |

## Sizes

Heights are fixed so rows line up from pane to pane.

| Name | Value | For |
|---|---|---|
| `control` | 28px | Height of anything you press in the header, the control bar and the last line. Also the hit area of a point on a picture. |
| `thumb` | 44px | On a phone, the least height and width of anything you press. What is drawn of it stays `control` high, in the middle. |
| `title-bar` | 24px | Title bar of a pane or a block, and the buttons in it. |
| `header` | 32px | The top strip and the last line. |
| `toolbar` | 34px | The control bar under the header. |
| `knob` | 56px | A dial, drawn on a 28-dot grid at two pixels a dot. |
| `block-min` | 104px | Narrowest a block gets before the chain scrolls sideways. |
| `block-max` | 164px | Widest a block gets. |
| `band-max` | 176px | Widest an EQ band card gets. |
| `side` | 188px | The column with a block’s name and actions. |

## Lines and corners

There are no shadows.

| Name | Value | For |
|---|---|---|
| `edge` | 2px | Every border, outline and focus ring. |
| `menu-top` | 8px | The heavy top edge that marks a list you pick from. |
| `lane-edge` | 4px | The left edge of a lane inside a split. |
| `cut` | 13px | The cut at the bottom right of a block, a band and a tile. Outside edge. |
| `cut-inside` | 12px | The same cut on the inside, one pixel less so the frame keeps its width. |
| `corner` | 0 | Every corner is square. A cut corner (`cut`) is the only other kind. |

## Type

The pair of faces in use. `Look` sets these for everything inside it. The values below are the `pixel` pair.

| Name | Value | For |
|---|---|---|
| `title-size` | 16px | Size of the title face. Use it at 1, 1.5 and 2 times only: pixel faces blur in between. |
| `title-weight` | 400 | Weight of the title face. |
| `title-width` | normal | `condensed` for Martian Mono, else `normal`. |
| `text-size` | 16px | Size of the text face. |
| `text-weight` | 400 | Weight of the text face. |
| `text-width` | normal | `condensed` for Martian Mono, else `normal`. |
| `text-line` | 19px | Line height of text. |
