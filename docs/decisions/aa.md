# AA roadmap · From dry vocal to a mix you can publish

**Give AA a dry vocal and the official instrumental. Open REAPER and hear a convincing mix.** You should be able to see every setting, hear what it changes and understand what still needs attention. Ideally you leave it alone. When you do make changes, the first mix should save work and protect what you liked about the performance.

AA is a local command-line tool. REAPER is the listening and editing environment. No separate app, web interface or hosted audio service is planned. The official instrumental is the backing track. Finished songs and covers can inform the production style without becoming a required third input.

## What works today

The preview accepts aligned WAV or FLAC exports. `meek prepare` creates a folder with the original media copies, a mix plan, reports and a REAPER importer. It suggests fader levels, shared headroom trim and short pre-FX vocal gain cuts. `meek retained` compares snapshots with the plan. The section report suggests post-FX vocal volume auditions without writing them to the project. Windows synthetic tests verified timing, gain and relocation. An optional `--foundation` trial builds a separate vocal chain with bundled ReaEQ and ReaComp for low-mid EQ, leveling and frequency-triggered de-essing. The optional `--space` project adds independent, filtered room and echo sends to the vocal. AA estimates send levels from the vocal and the backing at the expected return time. It can omit a busy echo or defer space on a possible existing tail. Matched listening still determines whether these settings help. An opt-in `--responsive` trial varies insert strength and checks for recurring peaks. The preview uses fixed rules. It does not apply a full processing chain, learn preferences or establish production quality.

## What the first mix should deliver

- **A mix you can hear.** An editable REAPER project with automation, processing and routing, plus a way to compare the result with the unprocessed tracks at matched loudness.
- **Settings you can reproduce.** For each move, report the track, time range, processor, signal order, parameter values and units. Distinguish suggestions from settings REAPER confirmed.
- **An explanation you can act on.** Tell the mixer what AA heard, why it chose the move, what it deliberately left alone and how to audition or undo it. Flag uncertainty and prioritize the few passages worth checking.

For example, if the vocal disappears under guitars in a chorus, first check whether the issue is level or frequency overlap. Compare a small ride with a tonal change, listen against the full backing and keep the least intrusive effective move. Show its exact settings. If neither helps, mark the passage for review.

## The six stages

### 1. Establish the foundation · preview available

[Verify the two-track handoff](https://github.com/sweeneyngo/meek/milestone/14) and [establish the first balance](https://github.com/sweeneyngo/meek/milestone/15). Preserve alignment, rests, unequal tails and source files. Make suggested gain moves reversible. Verify the saved project after moving and reopening it. Record a [manual baseline](../qa/prepare-baseline.md) before evaluating further changes.

### 2. Diagnose the mix · early preview

The [listening checks](../guides/prepare.md#review-the-dry-vocal) report level and spectral overlap against the backing, plus dynamics, brightness, brief high-frequency bursts and stereo tails in the vocal. The thresholds have synthetic controls. Real-song accuracy and listener preference remain unmeasured.

[Analyze the vocal against the backing](https://github.com/sweeneyngo/meek/milestone/18) through a sparse verse, a dense chorus and a passage the singer likes. Separate masking from low level, isolated peaks from deliberate lifts, and harshness from a bright performance. Assess dynamics, tone, sibilance and space. Give timestamps and confidence. Test each diagnosis on an injected problem and an unchanged control. An uncertain diagnosis should lead to a listening note before any processing.

### 3. Learn from production references · preview available

[Build a private reference library](https://github.com/sweeneyngo/meek/milestone/19) from user-approved mixes, songs and covers. Compare similar passages at matched loudness. Estimate ranges for vocal prominence, tonal balance, dynamics and perceived depth. Label estimates from stereo mixes as uncertain. A finished master cannot reveal exact plugin settings or isolate a vocal reliably in every case. Support two-file operation with conservative defaults and explain when no reference fits.

### 4. Build an editable vocal mix · planned

[Translate findings into a REAPER chain](https://github.com/sweeneyngo/meek/milestone/20). Use only VST effects and JSFX bundled with REAPER. Exclude third-party processors, including separately installed JSFX. Start with gain and phrase automation. Add corrective or tonal EQ, compression, de-essing, reverb and delay sends only where justified. Preserve the official backing. Verify processor identity, parameter units, bypass, routing and actual host settings after reopening. Unsupported moves stay in the report. Never claim a setting was applied without evidence.

### 5. Evaluate and refine · v1 release decision

[Measure what remains](https://github.com/sweeneyngo/meek/milestone/16). Render through REAPER, check timing and peaks, and compare the neutral, assisted and manual mixes [at matched loudness](../qa/prepare-ab.md). Check against relevant references in context. Change one thing at a time and revert regressions. Track active editing, waiting, suggestions kept or reversed, audible defects and listener preference.

For v1, demonstrate a useful audible starting mix across real songs, fewer necessary repairs or less active editing, and no new damage to clean controls. Record where a listener would still hesitate to publish. A good measurement alone cannot establish preference. [Real paired trials](https://github.com/sweeneyngo/meek/issues/151) remain outstanding.

### 6. Personalize from approved mixes · later

[Learn individual preferences](https://github.com/sweeneyngo/meek/milestone/21) from explicitly approved local examples. Pair the inputs and initial plan with the approved settings and the reason for each change. Start with a bounded vocal-level preference, separate from overall headroom trim. An unchanged default or ambiguous snapshot is insufficient evidence. Compare with the fixed planner on whole songs excluded from fitting. Require fewer corrections and favorable listening before adopting a preference. Make profiles inspectable, editable, optional and removable.

## Scope

Stages 1–5 define the AA v1 goal. Stage 6 builds on a dependable general mix. Track [extensions](https://github.com/sweeneyngo/meek/milestone/17) separately. Prioritize work that makes the mix sound better, makes a decision easier to understand or reduces the effort needed in REAPER.
