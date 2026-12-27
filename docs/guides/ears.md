# What meek hears

Every word on a block, and nearly every number in a report, comes from one of twelve readings. This page says what each one listens to.

<a href="https://ifuxyl.dev/meek/guides/#ears"><img src="https://ifuxyl.dev/meek/pictures/ears.png" width="740" alt="One line of the original and of yours. A narrow strip just after it is lit: the original still rings there, and yours is silent."></a>

**[Press it instead](https://ifuxyl.dev/meek/guides/#ears):** each reading drawn on the demo song like this one, the reverb, and played for both voices.

Both voices are read where the original sings, and in the rests after its lines. Yours is then set against the original's.

## While someone sings

### level

How loud the voice is over the music, line by line.

- **Exactly:** voice minus music in loudness, K-weighted as in LUFS, then yours minus the original's for each line. The median of those counts, together with what the suggested EQ does to the level.
- **Close enough:** 1 dB
- **Word:** `Too quiet` `Too loud`
- **Turns:** the level
- **Stays quiet:** about a line you don't sing. It is listed and left out, and so is one more than 20 dB under where it should be.
- **In the code:** `level`

### swing

How far the lines are from each other, and which ones stick out.

- **Exactly:** each line, and each part of the song, against the original's, once both vocals are equally loud. One that is off gets a volume move of its own. The number is the 90th percentile of the lines' levels minus the 10th.
- **Close enough:** no line 1.5 dB or more off, and no part 1 dB or more off. In `meek check`, the two numbers within 1.5 dB.
- **Word:** `Jumps around`
- **Turns:** the volume moves
- **In the code:** `spread`

### evenness

How far the loud and the soft moments of one line are apart. A compressor changes this.

- **Exactly:** the 90th percentile minus the 10th of loudness over 50 ms within a line, then the median over the lines. Moments more than 15 dB under the middle of their line don't count.
- **Close enough:** 1 dB
- **Word:** `Squashed` `Uneven`
- **Turns:** the compressor's threshold and ratio
- **Stays quiet:** when an echo fills the original's rests and its time can't be read, because the lines have it in them.
- **In the code:** `micro`

### tone

The voice's own balance from low to high, a third of an octave at a time.

- **Exactly:** each third of an octave against the voice's whole loudness, yours minus the original's. It starts at 1.5 times the higher of the two middle pitches, because below that you hear the singer and not the mix. A cut that the original has and yours hasn't is asked for whole. The rest of the difference may be the singer, so meek only goes 0.4 of the way: it smooths it over about an octave and a third, lets no band of it count for more than 12 dB, fits up to four bells, shelves and cuts in all, and turns each bell and shelf by that much. It works this out once, from your vocal as you dropped it. A high cut needs 3 bands in a row, up to the highest that can be compared, that are 15 dB or more under yours. A low cut only comes beside a high one, and only if the two voices sing within 3 semitones of each other.
- **Close enough:** when your EQ brings it as near as meek's own would, or nearer. It asks for no band under 1 dB, and for none that would bring it less than 0.25 dB closer. What still differs then is said and not counted
- **Word:** `Dull` `Harsh` `Hollow` `Honky` `Thin` `Muddy`
- **Turns:** the EQ
- **Stays quiet:** about a band where the music left over is within 8 dB, or where one of the voices has nothing. Over 9 kHz the music left under the singing counts too, and not only in the quietest seconds. Music left over can hide a cut too.
- **In the code:** `tone`

### presence

The words, where the music buries them most.

- **Exactly:** voice minus music from 1 to 5 kHz, at the 10th percentile of sung moments, once both vocals are equally loud.
- **Close enough:** 2 dB
- **Tip:** `Duck the music's 1–5 kHz under the voice`
- **Turns:** nothing by itself, because every unit moves it a little. If the words are still buried at the end, duck the music.
- **Stays quiet:** while meek leaves some of the tone as it is. This is the tone at its worst moments, so it may be your voice too. The row still has both numbers, and doesn't count.
- **In the code:** `presence_p10`

### esses

S, sh and breath, where they stand out most from the music.

- **Exactly:** voice minus music from 5 to 10 kHz, at the 99th percentile of sung moments, once both vocals are equally loud.
- **Close enough:** 2 dB
- **Tip:** `De-ess: your esses are`
- **Turns:** nothing by itself. The EQ moves it, and so does your de-esser.
- **Stays quiet:** while meek leaves some of the tone as it is, as for `presence`. So a take that really hisses isn't told so while its tone differs too.
- **In the code:** `sib_peak`

### width

How far the voice spreads to the sides while someone sings.

- **Exactly:** the energy at the sides over the energy in the middle. A dry voice in the centre has none, and `meek check` prints that as -60.
- **Close enough:** 3 dB
- **Word:** `Too narrow` `Too wide`
- **Turns:** the reverb's amount, if a delay, music left over or noise hides the rests. If only the fall of the reverb is hidden, it sets the decay. If nothing is, the readings below set the reverb, and this one follows.
- **In the code:** `width`

## After a line

These need lines with at least 0.8 s of rest after them. Where there are none, or music hides them, meek hears the reverb, its decay and the delay [between the words](#what-else-it-hears).

### reverb

A fifth of a second, just after a line ends, against the line itself.

- **Exactly:** the mean energy from 0.1 to 0.3 s after a line, over the line's own. The median over the lines counts.
- **Close enough:** 3 dB
- **Word:** `Dry` `Too dry` `Too wet`
- **Turns:** the reverb's amount. If a delay, music left over or noise hides the rests, `width` sets it instead.
- **Stays quiet:** when the original's reverb is within 6 dB of the music left over, or the noise in your recording is loud enough to hide yours. And when an echo fills the original's rests and its time can't be read. Then the readings below stay quiet too.
- **In the code:** `tail_early`

### decay

How fast the reverb falls.

- **Exactly:** a straight line through the loudness from 0.1 s after a line to 2.5 s at most, carried on until it is 60 dB down. It stops sooner where music left over or noise takes over, and needs 0.2 s and 10 dB of fall.
- **Close enough:** 0.3 s
- **Word:** `Too short` `Too long`
- **Turns:** the reverb's decay. If the music hides how the reverb falls but not the reverb itself, `width` sets it, from 1.5 to 3 s. If something hides the rests altogether, it stays at 1.5 s, or the sides of the rests set it if that something is a delay. The reverb then gets no longer than it takes to make them as loud as the original's.
- **Stays quiet:** when either voice has a delay, because the repeats hide the fall, and when the original's reverb is within 16 dB of the music left over.
- **In the code:** `tail_rt60`

### reverb tone

Whether the reverb is darker or thinner than the voice that feeds it.

- **Exactly:** from 0.1 to 0.7 s after a line, the reverb's balance against the line's own: the highs (4 to 13 kHz) and the lows (100 to 400 Hz), each against the middle (0.8 to 2.6 kHz).
- **Close enough:** 2 dB
- **Word:** `Too dark` `Too bright` `Too thin` `Too muddy`
- **Turns:** the reverb's high cut and low cut. If something hides the rests, they stay at 7 kHz and 200 Hz.
- **Stays quiet:** when the original's reverb is within 12 dB of the music left over. And about the lows or the highs alone when the music may hide a part of them, as a loud bass does.
- **In the code:** `tail_highs` `tail_lows`

### reverb width

How wide the reverb is by itself.

- **Exactly:** the energy at the sides over the energy in the middle, from 0.1 to 0.7 s after a line.
- **Close enough:** 3 dB
- **Word:** `Too narrow` `Too wide`
- **Turns:** the reverb's width. If something hides the rests, that stays at 100 %. Under a delay this reading and `reverb` set the decay instead: together they say how loud the sides of the rests are, and only the reverb is there, because the repeats stay where the voice is.
- **Stays quiet:** when the original's reverb is within 16 dB of the music left over, or its sides by themselves within 6 dB.
- **In the code:** `tail_width`

### delay

The end of a line coming back.

- **Exactly:** where notes start in a line's last second, compared with the rest after it at every distance from 60 ms to 1 s. The distance that matches best is a delay if the match is 0.35 or more over at least 3 rests and stands out from the other distances, and if the rests rise and fall as the line did. But a first copy that is loud counts as part of its line, and then the second or third one matches best. So a half and a third of that distance are tried as well, each a step of 10 ms shorter and longer too. The delay is the one at which the whole row of copies rises and falls most like what came that much earlier: from 0.5 times that distance before the end of the line to 2 times after it. Where an echo must be what fills them, 2 rests are enough: they are 6 dB narrower than the voice, and most reverbs are wider. The first copy gives the amount, and the second against the first gives the feedback. If the original has a delay, yours is looked for at that time first, because an echo can sound stronger at twice its own time. There the rests alone have to rise and fall as the line did, with a match of 0.6 or more. The time at which they do so most closely has to be within 5 % of the original's. It is read between two steps of 10 ms, and 3 ms are added, because an echo sinks into what is left of the voice and seems to come that much too early. No time under 0.7 times as long may come to 0.8 of that match. So an echo of half or twice the time isn't taken for the original's. Only if yours isn't there is it looked for as the original's is.
- **Close enough:** 5 % in time, 4 dB in amount, 3 dB in feedback
- **Word:** `Missing` `Different` `Not in the original`
- **Turns:** the delay's time, amount and feedback. The reverb and the end of the word sound at that moment too, so the amount can end lower than what was read, but by 4 dB at most.
- **Stays quiet:** when it finds no delay in the original, and the original's reverb is within 12 dB of the music left over, which could hide one, or fewer than 3 lines have a clean rest to hear one in. And when what it finds may be the music itself: the reverb is within 6 dB of the music left over and the repeats fall by less than 6 dB each, or they fall by less than 1 dB each. And when an echo must be what fills the rests, but its time can't be read. Or when the original has one, you have sung only some of the lines, and fewer than 3 of them have a rest to hear yours in, unless yours is dry.
- **In the code:** `delay`

## What else it hears

**Between the words.** In a whole song a voice drops by 12 dB and more hundreds of times, and what is left then can't be less than what a reverb or an echo still rings. So meek tries reverbs of 26 lengths and 31 levels and echoes from 90 to 720 ms, works out what each would leave after every drop, and keeps what explains the most of them. A breath or a soft end is louder than that and costs nothing. It takes 2 s of drops, and the two halves of the song have to agree on the length. An echo has to be clear if the rests don't have it too: if it isn't, `meek check` says how far apart its repeats may be, and leaves it to your ears. If the rests and the gaps are more than 1.35 times apart in length, meek believes the rests only from 6 of them on, and else says neither.

Yours is read the same way, and one is only called different if meek is sure of both. How loud a reverb is counts against the dry voice then, and 4 dB is close enough. So is 35 % in length, or 0.3 s if that is more. The tone and the width of a reverb come from the rests alone. A song that an older meek measured has none of this until you measure the original again.

In 110 whole songs that were made up from known effects and mostly real singers, reverb and echo together are right in 66, and wrong in 13. By the rests alone those were 51 and 13. A voice that comes alone gains next to nothing.

`finish` goes by the gaps wherever they are sure, or by the sides, also where the rests can be read. How loud a reverb rings after a line hangs on how you end that line, and a word let go too soon would get you far too much of it. Where nobody is sure, `finish` sets the reverb that explains the most of the gaps, and under an echo the softer one of the two. It says that this is a guess, how long the reverb is, and what to listen for. In 66 of those 110 songs yours then has the right reverb and echo, and by the rests alone it was 31. In 27 new songs it was 13.

**At the sides.** The voice is in the middle, and most of a reverb and many echoes are at the sides. So meek also takes the sides for what the middle was a moment ago, once it went through the space, and asks which reverb or echo makes the most sense of them. That needs no rest and no gap, and it tells a reverb from an echo that rings with it. Both halves of the song have to say the same. An echo that is heard there counts everywhere, and one that only the rests seem to have, and that makes no sense of the sides, counts as none. How loud, long and wide the reverb is there only sets a finished song: `meek check` and `match` don't go by that. A mono reverb, or a doubled voice, says nothing at the sides.

**Your own voice.** No two singers have the same tone, and nobody can hear in one song which part of a difference is the voice, the microphone or the mix. So meek mends a part of it and says what it leaves. The EQ's block has a word for each case:

| Word | What it means |
|---|---|
| `Dull` and the others | the lows, the middle or the highs are 6 dB or more off, which is a lot for two voices. Or a cut is missing |
| `Close` | there is an EQ to set, and the difference is one that two voices can have |
| `Set` | your EQ is as far as meek goes. The tone still differs, and that may be your voice |
| `Match` | nothing is missing, and nothing worth a word is left |

The first two count as one thing to do, and the last two as none. Above the open EQ, and in `meek check`, a sentence says how far off the tone still is, and where. If more than one place is off, it names the one that makes up most of the difference. If your vocal was 6 dB or more off as you dropped it, that sentence names the microphone first, and does so after a match too, as long as something is left. It is no proof: of 15 pairs of real singers in the same mix, 5 were that far apart. meek can't tell a dull microphone from a dark voice, so the rest is for your ears. If most of what is left comes from your compressor or your reverb, it says that instead.

**Its own EQ.** Drop a render with meek's EQ in it, and that EQ isn't asked for once more. meek holds each new vocal against your last twelve checks and what they asked for. That goes by the tone, so there are two things it can't know. If you sing anew through that EQ, drop the dry vocal. And a take that differs from the last one by just what that EQ does, such as the same one 2 dB brighter, is taken for a render. The sentence above the EQ says so then.

**Pitch.** Your voicebank may sing an octave or more away from the original singer. The pitch of both voices decides where tone starts to count. Your lowest note decides how high a low cut may go, unless the original's lows are cut off.

**Lines you leave out.** A line with no voice in it is left out of your readings, and out of the original's too. So an unfinished take gets the advice that the finished one would get for the lines that are sung. A song that an older meek measured still has the original read over all of its lines, until you measure the original again.

**What lies in your rests.** Noise, music from your headphones, and lines that you sing where the original rests, are left out of your readings: from where your voice has sunk into them until just before the next line. Else they would read as a reverb. The compressor still hears them, because they are in the sound.

**One part by itself.** All units but the level are set once for the whole song. So once the song matches, meek reads evenness, tone, width and everything after a line again in each part. Parts with the same name are read together. If one is off and the rest of the song isn't, or not half as far, its block says `Not in the Verse`, with the name you gave it. Two verses with names of their own can share what is off: neither counts as the rest for the other. But what the whole song clearly has, and the rest of it too, is the song's, and no part is named for it. A singer who is brighter in the chorus than the original looks the same as a mix that is, so meek says how that part differs, and what to change in your project if it isn't on purpose. A part has fewer lines than a song, so each reading is less sure. That is why it has to be off by 2 times what is close enough, or by 6 dB over the lows, the middle or the highs of its tone, or by a cut, and still be off without any one of its lines. After a match the song is in the middle between its parts, so the part that is further off is also held against the rest: that far from it counts too. So a part you sing only one line of is never named, and neither is one that you haven't sung. If the song only has letters, it says `Not in A`.

**Tempo.** It is found from the off-vocal, so that a delay can be named as a note: 370 ms at 120 BPM is a dotted eighth.

**Parts.** The song is split into parts from the off-vocal alone, wherever its sound or loudness changes for good. Cuts are picked at least 8 s apart, and one inside a sung line then moves to its nearer end. Parts that sound alike get the same letter, so verses and choruses usually repeat. Name them yourself if they are off: on the page under "Name the parts yourself", or with `--sections "0:00 Intro, 0:14 Verse 1, 0:45 Chorus"`.

**Music left over.** When meek has to take the off-vocal out of the full song, some music stays. It is measured in the quietest tenth of one-second windows, against the off-vocal. Right after a line there can be more, because a limiter is still letting go. So for the readings there meek also counts how far off it may have been about the level of the music. Tone and the readings after a line say when that is too much for them. [How far to trust it](trust.md) shows how much is too much.

## On the command line

`meek check` prints these readings under longer names, most of them with the original's number, yours and, from your second song on, the median of all your originals (`house`). It also writes `songs/<song>/timeline.html` in the data folder: each line's level against the original's, over the parts of the song.

meek never guesses what a setting does to a reading. It works out what `check` would read from a render with those settings, and that is how it finds them. [How meek works](https://ifuxyl.dev/meek/guides/#how) shows it unit by unit.
