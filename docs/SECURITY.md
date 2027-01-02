# Privacy and security

Meek runs on your computer. It starts no server and sends nothing anywhere. It reads your audio files and never changes them.

`diagnose` writes nothing. `records`, `reference` and `check` keep measurements in the meek folder in your home, or in `MEEK_HOME` if you set it. `reference` and `check` also keep what they need to compare a song again, so treat that folder as private.

Keep recordings, personal paths and notes out of Git, CI and issue reports. Automated tests use generated audio.

Report a suspected vulnerability privately to the maintainer. Use a synthetic file to show it where possible.
