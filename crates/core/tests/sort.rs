mod common;

use std::cell::RefCell;
use std::collections::HashMap;

use common::{Rng, SONG, eq, filter, mix, reverb, scale, shaped_noise, synth_song, synth_song_moved};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Track, track};
use meek_core::files::Wrong;
use meek_core::sort::{By, Heard, Is, Pair, Piece, Sorted, sort};

type File = (char, Audio, Track, Heard);

/// What files there are, each heard once, and each two of them laid on each other once, either way round.
struct Files {
    all: Vec<File>,
    pairs: RefCell<HashMap<(usize, usize), Pair>>,
}

impl Files {
    fn new(all: impl IntoIterator<Item = (char, Audio)>) -> Files {
        let hear = |(what, sound)| {
            let track = track(&sound, false);
            let heard = Heard::of(&track);
            (what, sound, track, heard)
        };
        Files {
            all: all.into_iter().map(hear).collect(),
            pairs: RefCell::default(),
        }
    }

    fn pair(&self, i: usize, j: usize) -> Pair {
        let (one, other) = (&self.all[i], &self.all[j]);
        let mut pairs = self.pairs.borrow_mut();
        *pairs.entry((i, j)).or_insert_with(|| Pair::of((&one.1, &one.2), &other.1))
    }

    fn at(&self, what: char) -> usize {
        self.all.iter().position(|one| one.0 == what).expect("a file")
    }

    /// Sorts them in every order, checks that it makes no difference, and gives what came of the order they were named in.
    /// `named` and `said` are about some of them.
    fn sorted(&self, set: &str, named: &[(char, &str)], said: &[(char, Is)]) -> Sorted {
        let files: Vec<usize> = set.chars().map(|what| self.at(what)).collect();
        let pieces: Vec<Piece> = files
            .iter()
            .map(|&i| &self.all[i])
            .map(|(what, _, _, heard)| Piece {
                name: named.iter().find(|n| n.0 == *what).map_or("1.wav", |n| n.1),
                heard,
                said: said.iter().find(|s| s.0 == *what).map(|s| s.1),
            })
            .collect();
        let first = sort(&pieces, |i, j| self.pair(files[i], files[j]));
        for order in orders(files.len()) {
            let turned: Vec<Piece> = order.iter().map(|&i| pieces[i]).collect();
            let other = sort(&turned, |i, j| self.pair(files[order[i]], files[order[j]]));
            for (at, &i) in order.iter().enumerate() {
                assert_eq!(other.files[at], first.files[i], "file {i} of {set} in the order {order:?}");
            }
            assert_eq!((&other.says, &other.missing), (&first.says, &first.missing));
        }
        first
    }
}

fn orders(n: usize) -> Vec<Vec<usize>> {
    if n == 0 {
        return vec![Vec::new()];
    }
    let rest = orders(n - 1);
    let with = |order: &Vec<usize>, at: usize| [&order[..at], &[n - 1], &order[at..]].concat();
    rest.iter().flat_map(|order| (0..n).map(move |at| with(order, at))).collect()
}

/// Noise with nothing under 300 Hz.
fn hiss() -> Audio {
    Audio(shaped_noise(&mut Rng::new(21), 40.0, 0.5, 0.1).0.map(|side| {
        let side: Vec<f64> = side.iter().map(|&v| f64::from(v)).collect();
        let high = filter(&side, |f| if f > 300.0 { 1.0 } else { 0.0 });
        high.iter().map(|&v| v as f32).collect()
    }))
}

/// The same sound as strings make it that are struck twice a second.
fn struck(x: &Audio) -> Audio {
    let falls = |s: usize| 10f32.powf(-((s % (SR / 2)) as f32) / (SR / 2) as f32);
    Audio(x.0.clone().map(|side| side.iter().enumerate().map(|(s, v)| v * falls(s)).collect()))
}

fn places(sorted: &Sorted) -> Vec<Option<Is>> {
    sorted.files.iter().map(|file| file.is).collect()
}

/// Made-up songs: the `o`riginal, its off-vocal as `m`usic, `y`ou, your finished `c`over, the original's `s`inger alone, and a `k`araoke
/// that somebody else has played. Then a `p`iece of the original, and one that ends with the singer alone, `a`, whose off-vocal is
/// silent for as long, `q`. A `l`ow voice sings to strings without `b`ass, and one who sings it again has a `h`um in the room. You with a
/// `f`an, the same with nothing at first, `g`, you with the music from your headphones, `e`, and a `t`hird song, which you sing yourself.
#[test]
fn files_in_any_order_get_their_places_and_what_nobody_can_tell_is_asked() {
    let (_, you, _) = synth_song(40.0, 12);
    let (karaoke, _, _) = synth_song(40.0, 13);
    // The original begins later than its off-vocal, as a video does.
    let late = 700 * SR / 1000;
    let original = mix(&SONG.inst, &scale(&reverb(&SONG.vocal, 1.2, -12.0, 1, -4.0), 8.0));
    let original = Audio(original.0.map(|side| [vec![0.0; late], side].concat()));
    let bright = [Band {
        kind: Kind::HighShelf,
        freq: 4000.0,
        gain: 4.0,
        bw: 1.0,
    }];
    let cover = mix(&SONG.inst, &scale(&eq(&you, &bright), 10.0));
    let piece = Audio(original.0.clone().map(|side| side[..15 * SR].to_vec()));
    let quiet = Audio(SONG.inst.0.clone().map(|mut side| {
        side[35 * SR..].fill(0.0);
        side
    }));
    let strings = struck(&hiss());
    let [low, again] = [(14, -16.0), (15, -15.0)].map(|(seed, half_tones)| synth_song_moved(40.0, seed, half_tones).1);
    let fan = mix(&you, &scale(&hiss(), -16.0));
    let mut later = fan.clone();
    later.0.iter_mut().for_each(|side| side[..6 * SR].fill(0.0));
    let rumble = shaped_noise(&mut Rng::new(22), 40.0, 1.0, 0.1);
    let all = [
        ('p', piece),
        ('a', mix(&quiet, &scale(&SONG.vocal, 8.0))),
        ('q', quiet),
        ('o', original),
        ('m', scale(&SONG.inst, -4.0)),
        ('y', scale(&you, -9.0)),
        ('c', cover),
        ('s', SONG.vocal.clone()),
        ('k', karaoke),
        ('l', mix(&strings, &scale(&low, 6.0))),
        ('h', mix(&again, &scale(&rumble, -14.0))),
        ('f', fan),
        ('g', later),
        ('e', mix(&you, &scale(&SONG.inst, -20.0))),
        ('t', mix(&mix(&strings, &struck(&rumble)), &you)),
        ('b', strings),
    ];
    let files = Files::new(all);
    let [o, m, y, s, c] = [Is::Original, Is::OffVocal, Is::You, Is::Singer, Is::Cover].map(Some);

    let usual = files.sorted("omy", &[('m', "Night Train (Original).wav"), ('o', "karaoke.wav")], &[]);
    assert_eq!(places(&usual), [o, m, y]);
    assert!(
        usual.files.iter().all(|file| file.by == Some(By::Sound)),
        "the sound counts, and not a name"
    );
    let says = ["the singer is in this one", "the same music, without the singer", "a voice alone"];
    assert_eq!(usual.files.iter().map(|file| file.says).collect::<Vec<_>>(), says);
    assert_eq!((usual.ask, usual.missing, usual.wrong), (None, vec![], None));
    let laid = files.pair(files.at('m'), files.at('o')).laid();
    assert_eq!((laid.lag, laid.wrong), (-(late as isize), None), "what adding the song would find");

    assert_eq!(places(&files.sorted("omsy", &[], &[])), [o, m, s, y]);
    assert_eq!(places(&files.sorted("aqy", &[], &[])), [o, m, y]);
    // No song is made of a piece where the whole of it is there.
    let whole = files.sorted("omyp", &[], &[]);
    assert_eq!((places(&whole), whole.ask), (vec![o, m, y, None], None));
    assert_eq!(whole.files[3].says, "a piece of another file");
    // Where a preview is all there is of the original, it is named, until somebody goes on with it.
    let mut preview = files.sorted("pmy", &[], &[]);
    assert_eq!(
        (places(&preview), preview.says.as_str()),
        (vec![o, m, y], "the original is too short")
    );
    let is_wrong = |sorted: &Sorted| sorted.files.iter().map(|file| file.wrong.is_some()).collect::<Vec<_>>();
    assert_eq!(is_wrong(&preview), [true, false, false]);
    preview.accept();
    assert_eq!((is_wrong(&preview), preview.says.as_str()), (vec![false; 3], "all three are here"));
    // Other music is not your voice.
    let other = files.sorted("omk", &[], &[]);
    assert_eq!((places(&other), other.missing), (vec![o, m, None], vec![Is::You]));
    // Your voice is in your cover, so nobody has to be asked. Without it there are two singers over the same music.
    assert_eq!(places(&files.sorted("omcy", &[], &[])), [o, m, c, y]);
    assert_eq!(places(&files.sorted("ocy", &[], &[])), [o, c, y]);
    let two = files.sorted("omc", &[], &[]);
    let ask = two.ask.clone().expect("a question");
    assert_eq!((places(&two), ask.text), (vec![None, m, None], "which one is you?"));
    let choices: Vec<_> = ask.choices.iter().map(|one| (one.file, Some(one.is))).collect();
    assert_eq!(choices, [(0, c), (2, c)]);
    let told = files.sorted("omc", &[], &[('c', Is::Cover)]);
    assert_eq!((places(&told), told.missing), (vec![o, m, c], vec![Is::You]));

    // Of another band's music only the names tell, and without them somebody has to.
    let strangers = files.sorted("oky", &[], &[]);
    assert_eq!(strangers.ask.map(|ask| ask.text), Some("which one is the original?"));
    let named = files.sorted("oky", &[('k', "Night Train (Karaoke).mp3")], &[]);
    assert_eq!((places(&named), named.wrong), (vec![o, m, y], Some(Wrong::Strangers)));
    assert_eq!(named.files[1].by, Some(By::Name));

    // One by one: what the next file tells is no question.
    let first = files.sorted("oy", &[], &[]);
    assert_eq!((places(&first), first.ask), (vec![None, y], None));
    assert_eq!(first.says, "only the original or its off-vocal is missing");
    let swapped = files.sorted("omy", &[], &[('m', Is::Original)]);
    assert_eq!((places(&swapped), swapped.wrong), (vec![m, o, y], Some(Wrong::Swapped)));

    // A word that both names have is what the song is called.
    let titled = files.sorted("oky", &[('o', "Karaoke Queen.wav"), ('k', "Karaoke Queen (Instrumental).mp3")], &[]);
    assert_eq!(places(&titled), [o, m, y]);
    // The off-vocal has no bass here, and the noisy take has. That makes the one no singer alone, and the other no off-vocal.
    let low = files.sorted("lbh", &[], &[]);
    assert_eq!(low.ask.map(|ask| ask.text), Some("whose voice is this?"));
    assert_eq!(places(&files.sorted("lbh", &[], &[('b', Is::OffVocal)])), [o, m, None]);
    // An off-vocal keeps the bass of its song. A voice with a fan doesn't, however little it rests.
    let alone = files.sorted("tgs", &[], &[]);
    assert_eq!(alone.ask.map(|ask| ask.choices.len()), Some(2), "the off-vocal or the singer");
    let strange = files.sorted("tkgs", &[('k', "Karaoke.mp3")], &[]);
    assert_eq!((places(&strange), strange.wrong), (vec![o, m, s, y], Some(Wrong::Strangers)));
    // It may be you, and meek asks you to look. What leaks out of your headphones is no reason to.
    let [fan, leak] = ["omf", "ome"].map(|set| files.sorted(set, &[], &[]));
    assert_eq!((places(&fan), places(&leak)), (vec![o, m, y], vec![o, m, y]));
    assert_eq!((fan.files[2].wrong.is_some(), leak.files[2].wrong), (true, None));
}
