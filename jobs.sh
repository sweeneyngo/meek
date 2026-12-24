#!/bin/bash
# Core's own tests, on one machine.
cd "$(dirname "$0")/repo" || exit 1
[ "$PART" = 0 ] || exit 0
cargo test -p meek-core --no-fail-fast 2>&1 | grep -E "^test |panicked|dB (off|left)|^test result|error(\[|:)" -A1 | grep -vE "\.\.\. ok$|^--$" | cut -c1-300 | sed 's/^/CORE /'
true
