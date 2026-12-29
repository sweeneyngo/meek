# Commands and keys

Everything on the screen can be typed. Press `/`, or click the last line. The list above the line shows what fits, and Tab fills it in.

Not on the page yet: the keys `l` and `p`, the commands `add`, `rm`, `mv`, `lock`, `split`, `route`, `part`, `close`, `bpm`, `titles`, `text` and `scan`, keeping a chain as a take, a whole chain typed as one line, `hear dry`, and a theme of your own colors.

## Keys

| Key | Does |
|---|---|
| `m` | match, or stop a match |
| `a` | switch between the original and you |
| `[` and `]` | the block before, the block after |
| `b` | turn the open block off or on |
| `l` | lock it, so meek leaves it alone |
| `u` and `r` | undo, redo |
| `p` | write the chain as one line |
| `space` | play, stop |
| `←` and `→` | 5 seconds back, 5 seconds on |
| `v` | hear a voice alone, or with the music |
| `y` | once a song is finished: switch between your cover and your take as it came |
| `t` | themes |
| `f` | pairs of faces |
| `1` `2` `3` `4` | the layouts `bench`, `focus`, `review` and `console`. `5`, for `library`, isn't there yet |
| `6` | `look`, and back from there |
| `/` | type a command |
| `Esc` | close what is open. Backspace on an empty line does the same |

## Commands

| Command | Does |
|---|---|
| `vocal \| eq \| fet 4:1 \| opto > plate 1.8s > 1/4` | type a whole chain as one line |
| `finish` | make the song: your voice on the off-vocal, with every block set that you haven’t turned yourself. A match that runs ends there. Then the same button says `save`, and `save again` once you have, until you turn something |
| `finish anyway` | the same from files that look wrong. For that take, `finish` does so from then on |
| `finished` | the finished song on the whole screen: to play, to save, beside the original and your take as it came, and what meek can’t change. Or why there is none. It opens by itself after the first `finish` of a take, and when you open a finished song again. From the blocks, the button beside `vocal` leads back to it |
| `save` | save the finished song. It goes where your browser puts downloads. After that the button has no color, because nothing is left to do |
| `match` | fit every unlocked block to the original |
| `match <block>` | fit just that block |
| `mix` | how it is mixed: the blocks, from whatever lies over them, such as the finished song. In the form for a new song, once all three files are there, it makes the song and goes to its blocks, and `finish` waits there |
| `<block>` | open it |
| `<block> <setting>` | set it. A setting is its name and the value: `comp.1 ratio 3`, `verb pre-delay 1/64` |
| `add <block>` | put a block at the end, or: add comp after eq |
| `rm <block>` | take a block out |
| `mv <block> <place>` | move a block |
| `bypass <block>` | switch it off or on |
| `lock <block>` | meek leaves it alone |
| `keep <block>` | stop suggesting anything for it until you turn it. `finish` leaves it as it is, and `match` still sets it |
| `split <block>` | run it beside the dry voice |
| `eq 2 3.2k +2 q1.1` | set band 2 of an EQ: its frequency, gain and width. Or of another kind: `eq 2 low cut 80`. A cut has no gain and no width, and a notch no gain |
| `route <name>` | start from another kind of chain |
| `part <name>` | match the song, the verses or the choruses |
| `close <how>` | loose, close or exact |
| `bpm 128` | set the tempo |
| `play` | play the song |
| `stop` | stop it |
| `go <time>` | to a time such as 0:25. Or from where it is: go +5, go -5 |
| `repeat <part>` | a part of the song over and over: verse, chorus.2. Or off, and the song goes on |
| `song <name>` | open another song. A finished one is there again as you finished it, and `undo` leads back to your take. What you turned after that, or without a finished song, isn’t kept, and the line says so when you are back |
| `songs` | the songs there are, which of them are finished and saved, which one is damaged, and a new one |
| `new song <name>` | the form for a new song. Its files can be dropped in any order, and meek says what it takes each for. Without a name, the song is called as its original's file is. With the name of a song there is, that one gets other files, each on a row of its own. `other files` under the list of songs does that too |
| `pick files` | all files of a new song in one window, in any order. What a drop of several files writes too |
| `original` | in that form: pick the song with its singer |
| `original <file>` | say of a file that is there already that this one is it |
| `off-vocal` | the same for the music without the singer. In that form, `vocal` does it for your voice |
| `off-vocal <file>` | that is this one |
| `singer` | the same for the original singer alone, if you have that |
| `singer <file>` | that is this one |
| `leave <file>` | take a file out of the form again |
| `start over` | take all files out of that form, and forget the name and the parts you typed |
| `name and parts` | what the new song is called, and where its parts begin |
| `another take` | sing the open song once more: that form, with the two files of the song in it, so it only waits for your voice. A file dropped on the finished song does this too |
| `sing later` | keep a new song without your voice. It waits in the list |
| `check my mix` | in that form, if what you gave for your voice has the music in it: hold it against the original as your whole mix |
| `swap` | the original and the off-vocal the other way round, when meek hears the singer in the wrong one. Both files are there already, and so is your vocal, so nothing is dropped again. It works after `go on anyway` too. In the form for a new song it is for the files in there |
| `vocal` | drop or pick your vocal or your whole mix. A file dropped on the page goes there too, and waits for `listen to it`. Several at once are a new song, or its next take if two of them are the same as before. Where meek can finish songs, one more take of only your vocal doesn’t wait, unless you have set a block yourself or switched one off, or never saved the finished song |
| `vocal <file>` | what a drop writes. Typed, it asks you to pick that file |
| `hear <what>` | original, you or dry. And `before`, once a song is finished: your take as it came, on the off-vocal, and as loud as the finished song |
| `show <pane>` | a pane, such as `in your DAW`: your settings as a mixer. If it isn't on the screen, it takes the place of the close up, or else of what you read. `show console for close up` says whose place it takes, and two that are both there change places. From `look`, it leads back to the layout you work in |
| `daw <name>` | the DAW you mix in: REAPER, FabFilter + Valhalla, Ableton Live |
| `music <on>` | the music on or off, to hear a voice alone |
| `theme <name>` | colors. Or your own: theme #0e0c0c #f1ece6 #ff4a14 #38b6e8 |
| `font <name>` | a pair of faces, for titles and for text |
| `titles <face>` | only the titles |
| `text <face>` | only the text |
| `dither <name>` | what the pictures are woven from |
| `dots <2-5>` | how big the dots are |
| `scan <on>` | screen lines on or off |
| `look` | colors, typefaces, dots and the names of the layouts, also before there is a song. Once more leads back to where you were. It is the word at the end of the header, and on a phone in the list under the title |
| `layout <name>` | bench, focus, review, console, look. Each keeps what you dragged and turned in it. Typed for the one that is open, it goes back to how it comes. Its key and its name beside `look` never do that. `library` isn't there yet. It needs a window of 1080 pixels |
| `take <n>` | what was off in an earlier check, beside the one before it. Only a check that became a finished song has a number, the one in the name of its file. Any other goes by its time: `take 14:02`. It only looks, so your blocks stay as they are. `take off`, or a press on its row, closes it |
| `undo` | one step back |
| `redo` | one step on again |
| `reset` | every knob back to the start. `undo` takes that back |
| `rename <name>` | give the open song another name. One that is taken, also in other capitals, is refused. Typed, the name ends at two spaces, as every typed value does |
| `parts <0:00 intro, …>` | the open song’s parts, by when each begins. `parts again` lets meek find them. Nothing is measured again |
| `delete <name>` | delete a song. Its folder moves to `deleted` in meek’s home, which is emptied after 30 days |
| `restore <name>` | bring a deleted song back. Right after deleting, so does `undo` |

To add a band to an EQ: `eq.1 + bell 3.2k +2 q1.1` or `eq.1 + low cut 80`. To take one out: `eq.1 - 2`. Every line that a press leaves can be typed again. Of a setting, what stands after the arrow counts: `comp.1  ratio 4.0:1 → 3.0:1`. What came of any other command stands after two spaces and is only there to be read: `undo  comp.1 on`.

## Adding one

- Start with a verb a mixer would say. Two words at most before the value.
- When it picks from a list, show the list while typing. Try each look on the screen as it is passed. What is heard waits for Enter.
- Give it a result line that says what changed: `comp.1  ratio 4.0:1 → 3.0:1`.
- When it is refused, answer with what works.
- Give it a single key only when it is used many times in a song.
