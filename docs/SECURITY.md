# Meek AA security

## AA session folders

Prepare writes byte copies of both inputs, JSON reports and executable Lua scripts into a new folder you choose. Snapshots add local JSON files. Protect the entire folder like the recordings. Only run scripts you trust, and use a blank project for import. The manifest fingerprints describe the input copies and plan. They do not authenticate the scripts. Keep personal media and session folders outside version control.

## Local server boundaries

meek is a program one person runs on their own computer. It has no accounts, and what you give it stays on your machine. This page says who can reach what, and which few lines hold that up, so that no change undoes one of them by accident.

## What is worth protecting

- **Your recordings,** often songs nobody else has heard, and everything measured from them. The optional server library defaults to `~/.local/share/meek`. AA uses the output folder you select.
- **The rest of your files.** What the page asks for is only ever written inside that folder.
- **The hosted site,** because people open it without a second thought.

## Who can reach what

| Who | Trusted | Why |
|---|---|---|
| You, on the command line | yes | Every path you give is used as it is. |
| The page that `meek serve` opens | yes | It is built into the program. |
| Other programs you run on that computer | yes | They could read the same files without meek. |
| Another website, open in the same browser | **no** | It can send requests to your own computer. |
| Other computers on your network | **no** | They get no answer at all. |
| A sound file from someone else | **no** | ffmpeg has to read it. |
| A pull request | **no** | It runs its own code in GitHub's checks. |

## What holds that up

| Rule | Where | What tests it |
|---|---|---|
| The server only listens on `127.0.0.1`. | `run` in [serve.rs](../crates/cli/src/serve.rs) | nothing |
| It only answers to the names `127.0.0.1` and `localhost`. A website that points its own name at your computer is refused. | `route` in serve.rs | `the_server_refuses_other_sites_and_odd_names` |
| It refuses to change anything for another website. | `route` in serve.rs | the same |
| It never tells a browser that other websites may read its answers: there is no `Access-Control-Allow-Origin`. | `respond` in serve.rs | nothing |
| A song's name is the name of one folder inside `songs/`. | `song_dir` in [store.rs](../crates/cli/src/store.rs) | `every_listed_song_opens_and_no_name_leaves_the_songs_folder` |
| A song is renamed and deleted inside meek's home. It is removed for good only 30 days after it was deleted. | [care.rs](../crates/cli/src/care.rs) | `a_song_is_renamed_given_other_parts_deleted_and_brought_back_without_losing_a_file` |
| An upload goes into one of four places. meek names the file, and the sender only picks its ending: up to five letters or digits. What the person calls it is kept as text beside it, only to be shown. | `upload` in serve.rs | `the_server_refuses_other_sites_and_odd_names`, `the_page_measures_an_original_and_checks_a_render` |
| A file that comes before its song has a name waits in `new/`. meek names it too, and what the person calls it is only ever shown. There are four at most, of 1 GB and 15 minutes each. They go once they are a song. If nobody has touched them for a day, they go the next time that meek starts or its page asks for them, which is a `POST` for that reason. For another take, the two files of a song that is there wait there too, as links or copies of its own. | `put` and `empty` in [tray.rs](../crates/cli/src/tray.rs) | `a_file_without_a_song_stays_in_its_folder_and_goes_after_a_day` |
| Files that wait become a song only under a name that is free, and only if they are the ones the page shows. The same two files again are the next take of their song. | `make` in tray.rs, `room_for` in [care.rs](../crates/cli/src/care.rs) | `three_files_without_names_become_a_finished_song_and_the_next_take_of_it` |
| The server does its heavy work in a second meek. What is to be done goes there as data, never as words on a command line. | `run` in [apart.rs](../crates/cli/src/apart.rs) | nothing |
| ffmpeg gets its words as a list, never as a line for a shell, and every file by its whole path, so that no name can be an address or an option. | `decode` and `encode` in [main.rs](../crates/cli/src/main.rs) | `a_vocal_becomes_a_finished_song` |
| A finished song is never written over a file that is there. | `add` in [store.rs](../crates/cli/src/store.rs) | the same |
| A song that the page has finished stays in that song's folder. meek names the file, and the page only says what to put into it. | `save_finished` in store.rs | `the_page_gets_the_song_that_the_command_makes_and_it_goes_with_its_take` |
| Something half-written never replaces a good file. | `replace` in store.rs | `an_upload_that_breaks_off_is_not_kept`, `saves_replace_files_instead_of_writing_into_them`, and for a finished song the one above |
| The weekly test opens a recording it has fetched only if the checksum is the one in the repo. | [recordings.sh](../scripts/recordings.sh) | nothing |
| Only `pages.yml` may change the site. It runs from `master`'s own files, and never takes what a fork has built. | [pages.yml](../.github/workflows/pages.yml), [copies.mjs](../scripts/copies.mjs) | [copies.test.mjs](../scripts/copies.test.mjs) |

## Known, and fine

- **There is no password.** Someone else who is logged in to your computer while meek is open can use it too.
- **An upload to a song can be as large as your disk.** Only your own page can send one. Only files that wait for their song have a limit.
- **A request that doesn't say where it comes from is let in,** so that `curl` and the tests work. Browsers always say it when they change something.
- **Files meek was told to measure are played from where they are,** also outside its folder. Those paths only come from you.
- **The guides load their typefaces from Google,** and the style guide's prototype also loads React from jsDelivr, held to its hash. The program and its page load nothing from anywhere else.

## When you change something

- A route that changes something is never a `GET`. The server doesn't ask a `GET` where it comes from.
- A route that takes a song's name gets it through `song_name`.
- Listening on another address, letting another website in, or sending anything to a server is a big choice. It needs a page in [decisions](decisions/aa.md) first.
- A workflow that runs a pull request's code gets no right to write. That is why `closed.yml` does nothing itself.

## Found a hole?

Open [an issue](https://github.com/sweeneyngo/meek/issues) that says you found one, without how it works, and ask where to send the rest.
