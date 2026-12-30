# Time one manual or assisted run

Use this optional local stopwatch with the [paired worksheets](prepare-baseline.md#check-a-manual-and-assisted-pair). From the checkout with Node 22 or later, start one process per run. Finish the manual baseline before hearing AA.

```sh
node scripts/trial-clock.cjs manual
```

For the later assisted run, use `node scripts/trial-clock.cjs assisted`. Keep the terminal open. Type one command and press Enter at each boundary. The monotonic clock measures time between commands, including the time it takes to switch. It starts idle and never watches your windows, keyboard activity outside the terminal or REAPER. Do not replay a list of commands or enter private notes.

| Command | Worksheet seconds |
|---|---|
| `prep` | `file_prep` |
| `setup` or `swait` | `active_setup` or `setup_wait` |
| `edit` or `ewait` | `active_edit` or `edit_wait` |
| `break` | `interruptions` |
| `export` | `export` |

Switching ends the previous phase. Returning to a phase adds time. Use `pause` to leave time uncounted, for example while writing notes. During `edit`, enter `mark 1`, `mark 2` or `mark 3` in increasing order at the corresponding repair. If you missed the first, start with `mark 2`. A mark records cumulative active editing seconds and keeps the clock running.

- Enter `import start` and `import stop` around host import. In assisted mode use `cli start` and `cli stop` for the CLI. These independent timers can overlap each other and any phase, even `pause`. Complete intervals accumulate into `import_elapsed` and `cli_elapsed`. Never add them to active time.
- If you observed no interruptions, enter `zero break` before finishing. Use `zero swait` or `zero ewait` for a confirmed absence of waiting. Only unused clocks accept `zero NAME`. Leave an unmeasured clock untouched.
- If you missed a boundary, `skip setup`, `skip import` or `skip` followed by another clock name discards that clock for the rest of the run. `skip edit` also clears repair marks. Invalid commands leave running clocks unchanged.
- Enter `finish` to stop the current phase and print one JSON result. Unused, skipped and still-open import or CLI timers are `null`. Closing input or interrupting the process before finishing yields no result.

Copy measured `seconds` into the corresponding worksheet fields. Copy each known `repair_elapsed` value to the matching `first_repairs` entry's `elapsed` field. Keep unknowns null and enter zero only when observed. The stopwatch never writes files, counts repairs or declares the run complete. Confirm the stopping point and fill in the other worksheet details separately.
