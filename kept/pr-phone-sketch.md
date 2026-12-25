Draw how meek works on a phone

The new look is drawn for a phone now, so the screens from the chain on can be built to fit one. You see one pane at a time, and the chain is the way from one to the next: `vocal | eq | comp > verb > echo | fader = mix` runs along the bottom, and every word in it is a place to go. This is only the drawing: meek itself is as it was.

<img src="https://raw.githubusercontent.com/sweeneyngo/meek/52262c4550dfa3d5c52ea7cb0bca3ab084a346b4/docs/style-guide/pictures/phone-path.png" width="740" alt="Five phones: adding a vocal, the chain as rows, one open compressor with its knobs, the readings, and the song. The chain runs along the bottom of each as one line of text.">

- **The whole way from a new song to a match** is drawn, on a made-up song: its files, your vocal, the chain, one block with its knobs, the readings, the song and your DAW. A list of your songs says which one is damaged and what to do about it.
- **A thumb on a knob turns it, and nothing scrolls under it.** The number of that knob stands above the thumb, 1.5 times as large where it fits, with one step down, one step up and the target beside it. Press the number to type another one.
- **Each block says how it compares,** with a word such as `dull` or `too dry`. [A table](https://github.com/sweeneyngo/meek/blob/52262c4550dfa3d5c52ea7cb0bca3ab084a346b4/docs/style-guide/components.md#steps) has every word and the reading it comes from, for #33. On a wide screen the words still have no place.
- **The phone's own way back** goes to the place you came from. It closes an open list or the typing line first, and skips a block that is gone. If the open block goes away, by `remove` or `undo`, you see the mix.
- **When room runs out,** the picture shrinks first. Under 600 px the last line goes, and what you type is answered over the lower edge of the pane. Then the last knobs go behind `more`. A number of a block never goes: one that has no room is one press away. The smallest screen is 320 × 430, or 560 × 270 lying down. A smaller one scrolls.
- **The last line is at the very bottom,** with `undo` beside it. When someone types, it stands right above the phone's keyboard.

[The decision](https://github.com/sweeneyngo/meek/blob/52262c4550dfa3d5c52ea7cb0bca3ab084a346b4/docs/decisions/phone.md) shows the two other ways that were drawn: a word for every pane, and one long page. To try all three, open `docs/style-guide/prototype/index.html?screen=phone` from a clone, and add `&way=words` or `&way=page`. To pick another one, change one word in `prototype/phone.js`, take the pictures again and swap a few lines in two pages.

**What it costs**
- The browser's own bars stay, because the page never scrolls. On a phone 812 px high that leaves 115 px of 292 for the picture of a compressor.
- `readings` and `in your DAW` are behind `mix`, two presses away from a knob.
- Every screen from here on has a second layout to build.
- Routes, suggestions, the patch file, a block's own file and the table of what you end up changing have no place on a phone yet.
- Adding a song has buttons, but no commands. They come with #37.
- `drive` has two words, but meek has no reading for them yet.

**For whoever reads the code**
- [On a phone](https://github.com/sweeneyngo/meek/blob/52262c4550dfa3d5c52ea7cb0bca3ab084a346b4/docs/style-guide/layouts.md#on-a-phone) says where each pane is, what a thumb needs, how the way back works and what goes away first. The rules for thumbs are at `Knob` and `Plot`, and seven parts are new. `thumb` (44 px) is a new size.
- `prototype/phone.js` and `phone.css` are the drawing. `ui/src` is unchanged.
- In `app.js`, a drag follows one finger only, and gives the old value back when the phone takes that finger away: a knob, a point of an EQ and a lift on the song. A point keeps its distance to a finger instead of jumping under it. With a mouse, dragging is as it was.
- One thing changed on a wide screen too: `eq 2 3.2k +2 q1.1` sets a band of an EQ, and has its row in `commands.md`. A band that can't be read is refused with that band's own line. Until now the answer was `eq.1: output`.
- `take-pictures.mjs` takes nine rows of phones as well.

**How it was checked**
In Chrome, with touches sent to it. The full round ran on `5a50abf`:
- 3008 screens: the pick in 32 states at 42 sizes, 317 to 1079 px wide and 267 to 1180 px high, among them just above and below every limit, then the two other ways, and all 12 pairs of typefaces at four sizes. Everything you can press is at least 44 px high and wide, and nothing is cut off or overlaps. One exception is meant: on phones 320 to 360 px wide and up to about 454 px high, one row of the EQ is pushed sideways.
- 1824 knobs taken in hand one by one, in all 12 pairs. In one pair `+` slid by a pixel, which `027235d` fixes.
- 214 checks of turning, wobbling, a second finger, a call, swiping, typing over a keyboard, the way back, `undo` with every block open, a refused command at ten sizes and turning the phone. All passed.

On `dfbabfc`:
- All 39 wide pictures are the same as before this branch, pixel by pixel.
- Every point, flag and lift was pulled into all four corners of its picture, 240 pulls at six sizes. None ends up over what is beside the picture.
- 1500 random presses, drags, commands and steps back in all three ways: no error and never a blank page. They found one label that stuck out of its picture, which the last commit fixes.
- `check.mjs`, `map.mjs`, `ears.mjs`, `trust.mjs`, the logo's check, the page's lint and its tests of themes and typefaces, and 110 links and pictures.

The last commit, `52262c4`, had checks of its own only, while it was being made: labels at 18 tempos in five pairs of typefaces, and in all 12 pairs every knob at both ends of its range at 560 × 270 and the numbers over a covered picture. Eight open blocks were measured at every limit.

**To run again before merging:** `52262c4` also changes `parts.js`, which the wide screen uses. So the 39 wide pictures have to be compared again, the 15 of phones too, and the full round belongs on the last commit.

**Not checked:** a real phone, and iOS. How its keyboard moves the page was tried with a stand-in, not with Safari. The knobs were turned by touches sent to Chrome, not by a thumb.

Part of #40, which stays open until the screens themselves fit a phone.
