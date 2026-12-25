# meek

meek hears how a cover's vocal sits next to the original's and sets a rack of EQ, compressor, reverb, delay and level that gets it there. Rust listens and solves, a Vue page shows it, and all of it runs on the person's own computer.

Read [the map of the code](docs/guides/map.md) before you change anything. It says what every file does and where to change what. "Negative results" in the [README](README.md) lists what was already tried and dropped.

## Commands

| To | Run |
|---|---|
| check a change | `/verify`: the tests for what you touched, then the real thing |
| run every check | `./check.sh`. The breaks at its end take long, and GitHub runs them too |
| run one Rust test | `cargo test -p meek-core --test behaviour <part of its name>` |
| run one page test | `pnpm -C ui test <part of its file's name>` |
| open meek | `cargo run --release -p meek -- serve`, then <http://127.0.0.1:7878> |
| work on the page | the same, with `pnpm -C ui dev` beside it |

## Easy to miss

- The page has its own copy of core. After a change in `crates/core` or `crates/web`, run `./scripts/wasm.sh`, or the page keeps the old rules.
- The `meek` program has the built page inside. After a change in `ui`, run `pnpm -C ui build` before you build the program.
- A changed rule needs a test that fails without it, and a line that breaks the rule on purpose: in `scripts/mutants.tsv` for Rust, in `scripts/ui-mutants.json` for the page.
- A new, moved or renamed source file belongs in `docs/guides/map.md`. Numbers and words from the code also stand in `ears.md` and `trust.md` beside it. `map.mjs`, `ears.mjs` and `trust.mjs` say what no longer fits.
- Core never touches a file or the network. `unsafe` is forbidden, and a clippy warning is an error.
- No recordings in the repo or on the site, with one exception: the weekly test's song is on the branch `recordings`, free to share with credit. The demo song is made from scratch by `scripts/demo.sh`.
- Set `MEEK_HOME` to an empty folder when you try something. Without it, meek uses the person's own songs.
- What the person reads on the screen follows "Words" in the [style guide](docs/style-guide/README.md).
- Read [what meek trusts](docs/SECURITY.md) before you change the server, how files are named or saved, or a workflow.

## Pull requests

- One topic each. `master` only takes one whose checks `test`, `site` and `breaks` are green, and GitHub starts none of them while there is a merge conflict.
- The title says what gets better, like "Play the song in the new look". The text starts with what changes for the person, then what a reader of the code should know, then **How it was checked** and **Not checked**. Say what got worse too, with numbers.
- Name the issue it closes. The [milestones](https://github.com/sweeneyngo/meek/milestones?direction=asc&sort=title&state=open) are the roadmap, and each gives its order.
- A big choice gets a page in [decisions](docs/decisions/README.md): the options, the pick and why.
