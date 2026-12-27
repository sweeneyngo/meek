# How far does meek follow your chain?

Decided on 25 December 2026. That `match` gives a part its own reverb and echo by itself was confirmed on 26 December.

**Pick:** you build the chain and lock what you like. meek sets the unlocked blocks, and says what is still off.

<img src="../style-guide/pictures/Chain.png" width="740" alt="A chain as the style guide draws it: five blocks in a row, each with a word for what is off, and a plus sign wherever another one could go.">

This is a drawing. The five blocks are what meek has today, one of each kind and always in this order, and a new song still starts with them. The `+` between them is what this page is about.

## Options

| Way | What it is | Why not |
|---|---|---|
| **You build, meek sets** | you add, move and lock blocks, and `match` turns the knobs of the unlocked ones | Picked. |
| meek builds too | `match` also picks the blocks, and you take out what you don't like | Very different chains read the same, so it would be guessing, and it would change what you built. |
| You set everything | meek only listens and shows how far off you are | You would have to know what every knob does first. That is what meek is there to spare you. |

## Why

- **The numbers don't say which chain it was.** In [ten ways of mixing](../guides/trust.md#mixes), meek's five blocks end 2.3 to 2.9 dB from the original, whether that had one compressor, two, a parallel one, four EQs or an amp. So the choice is one of taste, and that is yours.
- **How far to turn a knob is what meek is good at.** It works that out with everything else in place, whatever that is.
- **What you like is safe.** Nothing you locked moves, and nothing appears that you didn't add.

## Where it gets hard

| When | meek |
|---|---|
| a block has no reading, such as an amp | never turns it, and shows no word on it. It sets the others around it. |
| two compressors are unlocked | lets them share the work. Two at 2:1 do about as much as one at 4:1. |
| two other blocks of one kind are unlocked, such as two EQs | sets the last one that is on in that part of the song. The one before it stays as it is and says `by ear`. |
| no block could move a reading that is off | adds nothing. That reading offers a block, such as `+ comp`, and one press adds it. |
| a block is locked | leaves its values alone, in every part. You can still turn it yourself. |
| a block is switched off | leaves it off. Only you switch a block on or off. |
| a locked block is what is off | says so on the block, as `too wet`, and goes on with the others. Only another unlocked block of its kind can make up for it. |
| only one part of the song is off | gives a reverb or an echo its own amount, length and tone there. For everything else it names the part, as `not in the verse`, and waits for you: `part verse` and then `match` set only that part. |

## One chain, with values for each part

A block has values for the song, and in a part a knob can have a value of its own. What you don't change there follows the song. A block can also be on in one part only, which is how a phone voice gets into the verse. The order is the same all through. With a chain for each part you would make every change several times, and your DAW has one chain too, with automation.

Tried on a made-up song of a minute, this is how far the voice ends from the original's. A textbook mix ends at 1.1 dB there:

| Only one part has | One setting | Values for each part |
|---|---|---|
| a wet chorus | 3.3 dB | **1.2 dB** |
| a phone voice | 8.2 dB | 8.1 dB |

The phone voice needs an EQ that can cut, and meek had none when this was tried. With the very cut that made it, it ends at 1.3 dB, so that is the best case. The song and the way to measure are not those of the [ten mixes](../guides/trust.md#mixes), so don't compare the numbers with the ones there.

### What `match` does by itself

`match` gives a reverb and an echo their own amount, length and tone in a part, without being asked. Those can only come from the mix. In the [prototype](../style-guide/prototype/index.html) the reverb gets its amount that way too. Everything else waits for `part verse` and then `match`: a singer who is brighter in the chorus reads just like a brighter mix, and doubles read like a wider reverb. So how wide a reverb is stays the song's as well. Core can do all this, and the page doesn't ask for it yet. [`meek finish`](../../README.md) does, and because nobody turns a knob after it, it is more careful and hears more: it also looks where how wide the voice is and how loud its tail is say the same, and then keeps one setting unless the song reads clearly nearer to the original with values for the part, and no line much further from it.

- **What you set in a part stays.** Turn a knob there, and it is yours. If you set how much reverb or echo a part has, `match` leaves that block alone there. What `match` gave a part by itself, it can take back the next time.
- **A part needs two lines that you sing,** and so does the rest of the song. meek may name the verse and not the wetter chorus. Both sound the same.
- **An EQ in a part is a whole EQ.** The song's no longer counts there.
- **Two parts with the same name are one.** If only the third chorus is wetter, no chorus gets its own values, and nothing says so. `meek finish` may still make the verse drier than all three. Give it a name of its own first.
- **It misses some.** Under an echo that goes all through the song, meek only names a part with a wetter reverb. A part that is just 6 dB wetter mostly keeps the song's reverb, and so does every part with an echo of its own. Length and tone hardly show in a few lines, so a part mostly gets those only if its amount is another too. A louder echo in one part can be missed where all of the song echoes. In a bridge of three lines meek doesn't hear every echo, and one of half a second can go unheard.

## What it costs

- You can build a chain that never gets close. meek then says what is off, and no more.
- Of two EQs or two reverbs, meek can't hear which one should do what. It sets the last one, and the first is up to you.
- The page has to show whether you turn a knob for the song or for one part, and which knobs have a value of their own.
- In your DAW, values for a part are automation or a second track, so there is more to copy.
- Every block takes time. In a song of four minutes, meek's readings follow a turned knob after 36 ms with all five blocks on, 13 of them for the compressor. While one of them is untouched, meek works it out twice, which makes it about 50.

## A pick that can still change

**Do two more blocks come in?** An EQ that cuts and a doubler were not in the plan. The pick: yes. The EQ can cut now, so a phone voice all through the song can be copied. In one part alone core can do that too, with an EQ of the part's own, but the page can't ask for one yet, and the doubler isn't built. Until then meek only names the part with the phone voice or the doubles.

## Picking another one

If meek should add blocks too, `match` can press `+ comp` for you, and the rest stays. A chain for each part would change how a chain is saved, so it has to be decided before the first one is.
