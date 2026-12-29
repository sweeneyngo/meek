---
name: verify
description: Verify Meek AA v1 behavior before committing changes.
---

Run the checks in [Contributing](../../../CONTRIBUTING.md). Test prepare on generated aligned sources in a new folder and verify that a retry refuses to overwrite it. Compare the neutral and adjusted plans. Check retained against a matching snapshot and a mismatched run. For host changes use a blank isolated REAPER profile, relocate the saved project and verify timing, gain and snapshot readback. Keep private audio out of Git. Run ./check.sh for shared changes.
