# AA v1 preview

The v0 baseline is commit 135a00f. AA adds two commands. The old reference, check, finish, baseline and serve commands remain available. For a CLI-only build run `cargo build --locked -p meek` with Rust 1.88. To embed the browser UI, follow the [v0 build](../v0.md#get-it) before compiling the CLI.

## Make a session

1. Export the dry vocal and mastered backing from the same timeline start. Retain rests and tails. Use different files with one or two channels, PCM WAV or FLAC, 8–192 kHz, at most 900 seconds and 1.1 GB each. Install ffmpeg and ffprobe on PATH.
2. Run `meek prepare --vocal "dry vocal.wav" --inst backing.flac --out cover`. The parent must exist. Use a new name for each revision. A valid neutral result can still be opened. Failures return nonzero. Add `--json` for structured success or runtime error output. Clap handles argument errors separately.
3. In a blank, unmodified English REAPER project choose Actions → Show action list → Main → New action → Load ReaScript. Load and run **Open Meek.lua** from the output folder. If import fails, discard the test tab and investigate the error before trying a new blank project. Use **Meek.rpp** after the first save. Move the complete closed folder together.
4. Review relative levels and each reported jump at a comfortable listening level. Revert individual envelope points or disable the vocal pre-FX volume envelope. Reset both faders to 0 dB for the original relative level. Check peaks before playback. The optional `--neutral` flag suppresses every gain change, including headroom protection.
5. Run **Snapshot.lua** from that folder in the opened project before and after editing. It writes a new numbered JSON file. Compare each with `meek retained --bundle cover --snapshot cover/snapshot-1.json`. REAPER stores the run and role in each track's extended data so renaming and reordering are safe. Snapshots include ordered FX IDs and enabled flags. FX are unplanned. Fader and ride results distinguish kept, adjusted, removed, bypassed and unknown where applicable. Missing or ambiguous tracks and automation items can give unknown. Changes to the shape or position of individual points can count as adjusted or removed. No training or scoring happens.

## What travels with the project

The two media files are byte copies with fixed role names. plan.json contains deterministic decisions. manifest.json records run ID, version and SHA-256 fingerprints. report.json records the CLI result. Snapshots and projects stay local. Do not upload these folders or put them in a repository. After saving edits elsewhere, deleting an output folder leaves the original sources untouched.

The schema-1 plan has two fixed roles, vocal and instrumental. Source frames are native. Phrases and ride endpoints are integer samples at 48 kHz. Fader and gain values are dB. Each vocal ride is identified by start sample, before FX, with 960-sample ramps. Faders follow automation. Version aa-1 has no compressor, EQ, limiter, mastering, inferred synchronization or original-song dependency.

The 10 ms analysis uses K-weighted frame power. Activity comes from the vocal alone, within 28 dB of its peak and above the silence floor. Gaps up to 80 ms are bridged and spans under 180 ms excluded. Median backing minus vocal power in dB suggests a relative trim. At least 50 overlapping frames are required. The deadband is 1 dB, the correction limit 6 dB and excessive differences or dispersion cause abstention. Both faders may be reduced for a conservative 1 dB sample-peak margin. This is not a true-peak guarantee. Isolated 80–350 ms excursions at least 5 dB above the phrase median receive a 3 dB cut when the surrounding levels agree. These provisional settings need listening tests and can mistake sustained noise for singing.

## Evidence and release gate

Run `cargo run -p meek-core --example two_track` with an empty MEEK_HOME and `cargo test --test aa --test command`. The two-track example detected 0.990–2.020 s and changed its estimate from +2.1353 to −3.8647 dB after a +6 dB input change. The legacy CLI finish path still loads a song reference and uses the core finishing chain. Prepare calls features::track directly without a stored profile or rig.

Windows REAPER 7.76 x64, English, action 40408. A synthetic 44.1 kHz mono voice and 48 kHz stereo FLAC opened with a +2.14 dB vocal fader, unity backing and one −3 dB pre-FX cut over 1.200–1.410 s. A moved project reopened with identical readback. Snapshot left the project hash and dirty flag unchanged. A 48 kHz render measured +2.1401 dB and −3.0001 dB using the 250 Hz component, within 0.01 dB. The 500 Hz backing continued alone through the fourth second. A neutral render preserved the 0.25 peak impulses at samples 12000 left, 24000 both and 132000 right, with zero sample error and a three-second tail.

No real UTAU session or listener preference has been measured. Paired sample size is zero. Median time saved, retained real edits and listening preference remain unknown. Keep [the AA release decision](https://github.com/sweeneyngo/meek/issues/151) open until the [manual baseline](../qa/prepare-baseline.md) and [paired check](../qa/prepare-ab.md) are complete. Defer optional processing until an identified repeat edit warrants it.
