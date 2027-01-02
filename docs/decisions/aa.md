# Roadmap · A second pair of ears that shows its work

**Meek is a diagnostic tool.** It measures a mix, compares it with finished records and says what reads unusual, with the reason. The artist decides what to do about it.

## Why it changed

Up to version 1.3 Meek built a first mix in REAPER from a dry vocal. Staying inside the range of records turned out not to make a mix sound good. The measurements were still useful for seeing what was unusual in a mix, so that is the part that stays.

The mixing code is in the history, up to version 1.3.0.

## The rules for a claim

1. **Measured.** It comes from a fixed formula on the audio. The same files always give the same answer.
2. **Placed.** It says where in the song.
3. **Compared.** It names the range, where the range comes from and how far outside the mix is.
4. **Rated.** It says how far the measure can be trusted, and why.
5. **Tested.** Each measure has a planted fault it must catch and a change it must ignore.

Without all five, Meek stays silent or lists the topic under "Not checked". What engineers say can suggest a test or a new measure. It is never the reason for a claim.

## What works today

- `diagnose` reads nine measures against finished records.
- `records` moves the range toward records you like.
- `reference` and `check` compare a cover with the original singer.

## What is open

Nobody has tested whether the findings match what listeners hear. That comes first, because it decides which measures deserve their place.

1. **Do the findings hold by ear?** Change one unusual thing at a time in a real mix and compare at the same loudness, without knowing which is which. Lower the trust of a measure that doesn't hold.
2. **Ranges by genre.** Studies put the voice several dB further forward in rap and pop than in rock. One range for all can call a rock mix unusual.
3. **Read more of the song.** Passages where the balance changes a lot are left out today.
4. **More to check:** clicks and noise, room for the voice in the backing, width, doubles and harmonies. Each needs a measure that passes rule 5 first.

Meek won't tune, align, mix or master.
