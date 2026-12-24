# Logo

<img src="star.svg" width="300" alt="meek's star. Its left half is orange, its right half is blue. Both have the same uneven rays with stepped edges, and a gap runs between them.">

One star, twice. The left half is you, the right half is the original. They are the same half, turned around, and they have slipped a little apart. [Why it is this one](../decisions/logo.md)

## Files

| File | What it is for |
|---|---|
| [star.txt](star.txt) | the drawing itself: your half, typed as dots, on 40 and on 16 |
| [word.txt](word.txt) | meek's name in the same dots |
| [star.svg](star.svg) | the star from 40 pixels up, with its corners worn round |
| [icon.svg](icon.svg) | the star on 16 dots, for browser tabs and headers |
| [banner.svg](banner.svg) | the top of the README |
| [link.svg](link.svg) | what is shown beside a link to meek |

GitHub turns the last two into [banner.png](https://ifuxyl.dev/meek/pictures/banner.png) and [link.png](https://ifuxyl.dev/meek/pictures/link.png), because a link can't show an SVG.

`meek` types the star above its help, two dots in each character:

```
                     .'
                     :
                    ::
                   .:'     ,,"
                   ::    ,#"
           :.     :: ,,##"
            :::...:' ##,,,,,
             :::::: ##############,,,,
'''':::::::::::::: ######
          ''''':: ,#"""###
            .::'' ##     "#
          .:'    ##
        .''     ,#"
                ##
                #
               ,"
```

## Using it

- In two colors, your half is `you` and the other is `original`, whatever the theme. On a page without themes they are `#ff4a14` and `#38b6e8`.
- In one color, your half is woven from dots and the original's is solid. Typed, yours is light and the original's is heavy.
- Show the 16 dots at 16, 32 or 48 pixels, so that every dot stays whole.
- In a screen, put it once beside meek's name. It is not an icon for a block, a button or a state.

## Changing it

1. Change your half in `star.txt`. The other half follows.
2. If you changed the 40 dots, run `cargo test`. The command's test prints what `meek` shows now. Copy the star and the name at its top over the old ones in [logo.txt](../../crates/cli/tests/logo.txt).
3. Run `node docs/logo/make.mjs`. It writes the SVG files. If this page or the style guide's prototype still has the old star, it prints what should be there.

The parts page and the command read `star.txt` by themselves. GitHub checks that nothing was forgotten.
