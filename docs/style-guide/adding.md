# Adding to meek

> [!NOTE]
> Of these, meek has themes, pairs of faces and the first parts, in `ui/src/parts`. The rest don't exist yet, and this is the shape they are meant to take.

Everything that can vary is a small description in one place, used by the screen and the command line alike. In the prototype these are tables in `prototype/model.js`, `prototype/look.js` and `prototype/app.js`. In meek itself each should be a plain file in a folder, so a person can add one without touching the program.

| To add | Describe | Then it shows up in |
|---|---|---|
| A block | its name, controls and picture | the + menu, the shelf, commands, patches, `match` |
| A reading | its name, unit and how far off is too far | against the original, the score, suggestions |
| A route | a chain as one line | routes, `route <name>` |
| A DAW | the plug-in for each block, and its words | in your DAW |
| A theme | four or five colors | theme list, `theme <name>` |
| A pair of faces | a title face and a text face | type list, `font <name>` |
| A layout | rows, columns and panes | the names beside `look`, `layout <name>` |
| A command | a verb, what it takes, one line of help | the last line, the console |

## A block

```toml
# blocks/comp.toml
name  = "Compressor"
jp    = "圧縮"
about = "evens out words"
shows = "words"                  # its picture: tone, words or time
moves = ["evenness", "punch"]    # the readings it can reach

[[control]]
name  = "threshold"
unit  = "dB"
range = [-48, 0]
start = -14
meek  = true                     # meek may set it

[daw]
REAPER = "ReaComp"
"FabFilter + Valhalla" = "Pro-C"
"Ableton Live" = "Compressor"
```

- Give it one short name to type and one full name to read.
- Mark a control `meek = true` only when a reading can tell whether it is right. Leave the rest to the person: a knee, a tone, a style.
- Say which readings it moves. That is how meek knows what to offer when a chain falls short.

## A reading

- Name it with a word a mixer would use, and give it a unit.
- Set how far off it may be before you hear it. That distance decides when it turns white, and how much it counts in the score.
- Compare it with the same moment in the original, never with a fixed target.

## A route

Write it the way you would type it. Blocks it doesn't name are left out.

```
vocal | eq | fet 4:1 | opto 2:1 | deess | tape > plate 1.4s > 1/4
```

## A theme, a pair, a layout

[Themes](themes.md), [Faces](faces.md) and [Layouts](layouts.md) say what each needs and how to check it.
