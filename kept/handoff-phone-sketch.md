# Handoff: `phone-sketch`, the drawing for a phone (first step of #40)
Last commit `52262c4`, pushed, nothing uncommitted. No pull request is open. Its text, title in the first line, is `pr-phone-sketch.md`. The owner picked "Along the chain". Only the style guide changes, `ui/src` doesn't.
**The review** (made at `6c41b90`): 1 to 9 and b, c, d, e, h are fixed. a, f and g are left as asked, and the text says that g comes with #37.
- 1: when the open block goes, by `remove`, `undo` or `redo`, you see `mix`. The way back skips what is gone. 8: it first closes an open list or the typing line. Both are rules in `layouts.md`, "The way back".
- 2: the number you press is the one selected. A band that can't be read is refused, on the wide screen too. `eq 2 3.2k +2 q1.1` has its row in `commands.md`. 3: the row in hand follows the flag you drag.
- 4: under 600 px an answer lies over the lower edge of the pane until the next press. 5: the smallest screen is 320 × 430, or 560 × 270 lying down. 6: one condition for lying down, 560 px or wider and lower than 600.
- 7: two tables of words in `components.md`, "Steps". #33 gets built from them. 9: a lift goes back when the phone takes the finger away.
- b: `+` and `-` change `voices`. c: a second finger takes nothing in hand. d: the open word stays in view when the phone turns. e: another band is chosen after the last one goes, and back skips `add a block`. h: `pick` has its labels.
**Found beside the review, fixed:** a typed block name opens it from the mix, `+` stays in place, what you drag stays inside its picture, an open list survives the end of listening. In `52262c4`: words without room go whole, and a knob with a target and a time in ms no longer lies over the row above.
**Checks**
- `5a50abf`, the full round: 214 touches passed; 3008 screens, only the EQ row that is pushed sideways on purpose; 1824 knobs, 2 findings, fixed in `027235d`.
- `dfbabfc`: 39 wide pictures the same as before the branch; 13 of 15 phone pictures the same (`Steps` slipped by a row, and three times alone it was the same; `phone-small` differed in one row of pixels); 240 pulls to a corner, 0 real findings; 1500 random steps, 1 fault, fixed in `52262c4`; `check.mjs`, `map.mjs`, `ears.mjs`, `trust.mjs`, logo, lint, 46 tests and 110 links fine. Its full round was stopped before touches, knobs and screens.
- `52262c4`: only checks of its own while it was being made (labels, legends, knobs at both ends), all fine. Nothing ran after the commit.
**Open, in this order**
1. Done since, on `52262c4`: all 39 wide pictures are the same as at `fe8c3e7`, where the branch starts.
2. Compare the 15 phone pictures, look at any that differ and take those again: `node docs/style-guide/prototype/take-pictures.mjs <name>`. `phone-small` should be the same again.
3. Run the full round on the last commit, merge `master` if the command line is in by then, put the new commit into the text's four links, and open the pull request.
**Easy to trip over**
- My check scripts are in `checks/` beside this file. `unpack.sh <empty folder> <worktree>` sets them up on a new machine, and `round.sh` in there lists every turn.
- The prototype has no build, and its scripts share one global scope, so names must not clash. For about 300 ms after a drag, Chrome takes no tap as a click: that isn't a fault of the page.
- There before the branch and left: `copy` throws `newId is not defined`; `fader pan centre`, `fader pan 30 L` and a split's lanes can't be typed right. Not checked: a real phone, iOS.
