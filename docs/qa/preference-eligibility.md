# Check local vocal balance examples · #178

This optional offline check counts songs that have explicit permission and an isolated, measurable balance edit. It reads JSON only. It writes nothing, calculates no preference and leaves the fixed planner and safety trim unchanged.

## Reserve whole songs first

Keep one private directory outside Git for the complete study, including holdouts, repeated exports and withdrawals. Use one stable local song code across all takes, excerpts, mixes and revisions of the same song. Reserve whole songs before selecting examples. Put every row in one UTF-8 `study.json` and run the check once across the entire inventory.

The following template deliberately leaves permission and hashes unset. Supply both source hashes for every row from `manifest.json` (`vocal.sha256` and `instrumental.sha256`). Use lowercase SHA-256 hex throughout.

```json
{
  "version": 1,
  "records": [
    {
      "song": "s01", "split": "holdout",
      "vocal_sha256": null, "instrumental_sha256": null
    },
    {
      "song": "s02", "split": "candidate",
      "vocal_sha256": null, "instrumental_sha256": null,
      "personal_balance": null, "reason": null, "dry_vocal_verified": null,
      "folder": "case02",
      "manifest_sha256": null, "before_sha256": null, "after_sha256": null
    }
  ]
}
```

Holdouts need only the four identity and split fields shown. A withdrawal can use those same fields with `split` set to `candidate` and `personal_balance` set to `withdrawn`. Keep that row even after removing the reports. It blocks older approvals for the whole linked group. Leave missing permission null. Use `declined` for a refusal. Never infer approval from a saved mix, a listening vote or a timing worksheet.

## Bind an explicit approval to the readings

Only for a candidate the mixer has authorized for this purpose, use a direct subfolder named with letters, digits, underscores or hyphens. Keep the four files private. Run IDs can contain names.

| File | What to use |
| --- | --- |
| `manifest.json`, `report.json` | Unmodified copies from the same non-neutral AA bundle |
| `retained-before.json` | JSON from [meek retained](../guides/prepare.md#review-your-edits) on the untouched import |
| `retained-after.json` | JSON from the same project variant at the approved finish |

Use [two independent captures](retained-study.md#collect-the-two-readings) from the current snapshot writer. Check that the finish falls in a later clock second. The retained JSON preserves the original capture ID and time across exports. Neither field establishes consent. Older reports remain readable for individual review but cannot qualify without capture evidence. Never backfill missing IDs or times. New observations require fresh approval and matching hashes.

Check `item_placement` in both retained reports. For both `vocal` and `instrumental`, each of `position`, `length`, `offset`, `playrate` and `source_path` must be `matched`. A shifted or trimmed take can change the balance even when its gain stays fixed. A matching path confirms only the expected location. Older reports without placement remain readable and cannot establish an isolated balance edit. Leave missing readings absent.

Verify the dry source, snapshot order, unchanged monitoring and absence of other changes outside the measured controls. Leave ambiguous cases unapproved. Set `dry_vocal_verified` to `true` only after checking the source. Record the private reason for the relative level change in `reason`. Record `personal_balance` as `approved` only with the mixer's explicit opt-in to use this particular change for a personal vocal balance preference.

Bind the decision to the exact bytes of the manifest, before report and after report via the three corresponding hash fields. The manifest already binds `report.json`. For example, from the case folder in PowerShell, run the following and use the lowercase hashes in file order. Changes to the approved evidence require a fresh review.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath manifest.json,retained-before.json,retained-after.json |
  ForEach-Object { $_.Hash.ToLowerInvariant() }
```

## Read the aggregate

From the checkout with Node 22 or later, run the first command on the private study directory. The second command tests the rules using generated records only.

```sh
node scripts/preference-eligibility.cjs ../private-study
node --test scripts/preference-eligibility.test.cjs
```

`submitted` counts rows. `groups` counts connected sets of rows sharing a song code or either source hash, including indirect links. Codes ignore surrounding spaces, letter case and Unicode compatibility differences. Sharing a backing can conservatively combine distinct performances. Identical repeated approvals count once.

Each group contributes once to `held_out`, `eligible` or one reason in `excluded`. Holdout, withdrawal and approval checks run before opening reports. The final check for shared evidence uses only otherwise qualifying groups. Run IDs, capture IDs and timestamps stay out of the aggregate.

| Reason | What prevented eligibility |
| --- | --- |
| `split_conflict` | A candidate links to a holdout. Quarantine the entire group and resolve the split before evaluating anything. |
| `withdrawn`, `not_approved` | Any withdrawal takes priority over an earlier approval. Otherwise every row needs explicit approval and a nonblank reason. |
| `conflicting_examples` | Linked candidate rows differ. Reconcile the history privately without picking a favorable revision. |
| `context` | Dry source unverified, or a mismatch or gap in item placement, media controls, pre-FX envelopes, rides, inserts, returns or variant. Gain-only projects require the explicit unplanned FX result. |
| `unverified_evidence` | Missing, unreadable or inconsistent evidence, a neutral plan, a stopped import or a failed hash or run check. |
| `unverified_capture` | Either endpoint lacks a valid capture ID or timestamp, including legacy reports. |
| `reused_capture` | Both endpoints identify the same capture, even if the readings differ. |
| `unordered_capture` | The finish time equals or precedes the starting time. |
| `ambiguous_balance` | Missing or inconsistent static fader readings, an altered start, a reset fader or an unexplained change. |
| `no_relative_change` | The reported change in vocal minus backing is under 0.01 dB in magnitude. This includes equal headroom trims. |
| `shared_evidence` | Separate groups reuse a bundle run or either capture. All affected groups are withheld regardless of row order. |

Missing identities, duplicate JSON keys in the inventory, unexpected inventory fields or no holdout row stop the check. An empty usable holdout set or any split conflict leaves the study unsuitable for evaluation. No holdout or withdrawn report is needed.

The check relies on accurate declarations and unmodified CLI results. It cannot authenticate consent, recognize a renamed song with both inputs re-exported, join separate inventories or prove what was heard. Eligibility alone gives no reason to change the planner. [#178](https://github.com/sweeneyngo/meek/issues/178) still requires fewer corrections and favorable listening against the fixed planner on unseen whole songs.
