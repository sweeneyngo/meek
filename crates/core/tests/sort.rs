mod common;

use std::cell::RefCell;
use std::collections::HashMap;

use common::{SONG, eq, mix, reverb, scale, synth_song};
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

fn places(sorted: &Sorted) -> Vec<Option<Is>> {
    sorted.files.iter().map(|file| file.is).collect()
}

/// Made-up songs: the `o`riginal, its off-vocal as `m`usic, `y`ou, your finished `c`over, the original's `s`inger alone, and a `k`araoke
/// that somebody else has played. Then a `p`iece of the original, and one that ends with the singer alone, `a`, whose off-vocal is
/// silent for as long, `q`.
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
}
