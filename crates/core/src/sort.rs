//! Which of some files is the original, its off-vocal and your voice, in any order: by how they sound, and by their names only where
//! that leaves it open. Where neither tells, it asks. It gets sound and names and never a file, so that the program and the browser can
//! both use it.

use std::cmp::Ordering;

use serde::{Deserialize, Serialize};

use crate::align::align_to;
use crate::dsp::{Audio, FPS, HOP, NB, SR};
use crate::features::{Track, track};
use crate::files::{KIN, Wrong, alike_in};
use crate::stats::{db, mean32, median, percentile};

/// What a file is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Is {
    Original,
    OffVocal,
    You,
    /// The original's voice alone.
    Singer,
    /// Your voice and the music in one file.
    Cover,
}

/// How it was told.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum By {
    Sound,
    Name,
    /// You said so.
    You,
}

/// What one file is like by itself.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Heard {
    seconds: f64,
    silent: bool,
    /// The share of it that is a rest, from its first sound to its last, and how many rests a minute has.
    rests: f64,
    pauses: f64,
    /// How many seconds nobody plays before its first sound and after its last.
    still: f64,
    /// How far its quiet tenth is under its loud moments, in dB. A voice falls silent, music hardly does.
    depth: f64,
    /// The same without the silence of a file that hardly ever rests: there nobody plays yet, or any more, or all of the band waits.
    falls: f64,
    /// How much of its usual loud moment is under a voice, in dB.
    bass: f64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Like {
    Voice,
    Music,
    Either,
}

/// Loudness is read by the tenth of a second here.
const STEP: usize = FPS as usize / 10;
/// This far under the loud moments is a rest, in dB.
const REST: f64 = 26.0;
/// Music rests less often than this, by the minute.
const SELDOM: f64 = 2.0;
/// Music has more bass than this, by `Heard::bass`. Where it has less, that says nothing about the files.
const THIN: f64 = -20.0;
/// A file rests if this share of it does.
const RESTS: f64 = 0.02;
/// No song and no line of one is shorter than this, in seconds.
const SHORTEST: f64 = 2.0;
/// The loud moments of a file that has nothing in it are under this, on the scale of `Track::k`.
const NOTHING: f64 = -20.0;

impl Heard {
    pub fn of(x: &Track) -> Heard {
        let all: Vec<f64> = x.k.chunks(STEP).map(|k| db(mean32(k))).collect();
        let top = percentile(&all, 95.0);
        let rest = |level: &f64| *level < top - REST;
        let from = all.iter().position(|l| !rest(l)).unwrap_or(0);
        let to = all.iter().rposition(|l| !rest(l)).map_or(all.len(), |last| last + 1);
        let within = &all[from..to];
        let pauses = within.windows(2).filter(|w| !rest(&w[0]) && rest(&w[1])).count();
        let pauses = pauses as f64 * 60.0 * FPS / (within.len().max(1) * STEP) as f64;
        let sounds: Vec<f64> = all.iter().filter(|l| pauses >= SELDOM || !rest(l)).copied().collect();
        let sum = |v: &[f32]| v.iter().map(|&v| f64::from(v)).sum::<f64>();
        let least = 10f64.powf((top - 15.0) / 10.0);
        let loud = x.bands.iter().zip(&x.k).filter(|(_, k)| f64::from(**k) > least);
        let bass: Vec<f64> = loud.map(|(b, _)| db(sum(&b[..2])) - db(sum(b))).collect();
        Heard {
            seconds: x.k.len() as f64 / FPS,
            silent: bass.is_empty() || top < NOTHING,
            rests: within.iter().filter(|l| rest(l)).count() as f64 / within.len().max(1) as f64,
            pauses,
            still: ((all.len() - within.len()) * STEP) as f64 / FPS,
            depth: top - percentile(&all, 10.0),
            falls: top - percentile(&sounds, 10.0),
            bass: if bass.is_empty() { 0.0 } else { median(&bass) },
        }
    }

    /// Why it can't be any of the files that are asked for.
    fn nothing(&self) -> Option<&'static str> {
        if self.seconds < SHORTEST {
            Some("this is too short to be a song or a voice")
        } else {
            self.silent.then_some("there is no sound in it")
        }
    }

    fn never_rests(&self) -> bool {
        self.pauses < SELDOM && self.rests < RESTS
    }

    /// A voice alone falls silent between its lines and has no bass. Most of the voices tried rest 8 times a minute and more, and music
    /// hardly ever does. What is neither for sure, as a singer who holds the notes, is only told by the files beside it.
    fn like(&self) -> Like {
        if self.pauses >= 3.0 && self.rests >= RESTS && self.depth >= REST && self.bass < -16.0 {
            Like::Voice
        } else if self.never_rests() && (self.depth < 14.0 || (self.depth < 25.0 && self.bass > -16.0)) {
            Like::Music
        } else {
            Like::Either
        }
    }
}

/// Two files laid on top of each other.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct Pair {
    alike: f64,
    /// By how much the first is longer, in seconds.
    longer: f64,
    /// How much the first has that the second hasn't, as a share of all moments and pitches of a voice, and the other way round.
    over: [f64; 2],
    /// Where the second starts in the first, in samples, and how well it fits there: what `align_to` found.
    lag: isize,
    corr: f64,
}

/// How two files with the same music stand to each other.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Stands {
    /// They have nothing in common.
    Apart,
    /// The first has something over the second, which has nothing over it: a singer.
    Over,
    Under,
    /// Each has something of its own, as two singers do.
    Both,
    Neither,
}

/// One has a voice where it is this much louder at one pitch than the other, in dB, against how the two stand elsewhere.
const LOUDER: f64 = 10.0;
/// Of two singers over the same music, each had a third of what the other had and more, and an off-vocal had nothing over its original.
const NOTHING_OVER: f64 = 0.2;
/// Less than this says nothing. In real songs it was 0.08 and more, and next to none between two copies of one.
const HARDLY: f64 = 0.005;
/// The same song twice, one of them as an mp3, was 0.99 alike. An original and its off-vocal were at most 0.86.
const TWIN: f64 = 0.97;
/// An original that is shorter than this share of its off-vocal is a preview of it.
const PIECE: f64 = 0.5;
/// Two copies of one file are as long as each other, but for the bit that an mp3 adds, in seconds.
const SAME_LENGTH: f64 = 1.0;
/// Over less than this nothing can be said about two files, in frames.
const LAP: usize = 5 * FPS as usize;
/// A take that never falls silent has the song in it, from the headphones or the room, and goes up and down with it by 0.42 and more.
/// Other music did by at most 0.29.
const LEAKS: f64 = 0.35;

impl Pair {
    /// Lays the second on top of the first.
    pub fn of((a, ta): (&Audio, &Track), b: &Audio) -> Pair {
        // Without any overlap they have nothing in common.
        let Ok(laid) = align_to(a, &ta.k, b, true) else {
            return Pair::default();
        };
        // Only where both have sound: a piece of a song is as much of it as the whole.
        let from = laid.lag.max(0).cast_unsigned().div_ceil(HOP);
        let to = laid.lag.saturating_add_unsigned(b.len()).max(0).cast_unsigned().min(a.len()) / HOP;
        if to < from + LAP {
            return Pair::default();
        }
        let alike = alike_in(a, &laid.audio, from * HOP..to * HOP);
        let over = if alike < KIN {
            [0.0; 2]
        } else {
            over(&ta.bands[from..to], &track(&laid.audio, false).bands[from..to])
        };
        Pair {
            alike,
            longer: (a.len() as f64 - b.len() as f64) / SR as f64,
            over,
            lag: laid.lag,
            corr: laid.corr,
        }
    }

    /// The same with the first laid on top of the second.
    #[must_use]
    pub fn turned(self) -> Pair {
        Pair {
            longer: -self.longer,
            over: [self.over[1], self.over[0]],
            lag: -self.lag,
            ..self
        }
    }

    fn stands(&self) -> Stands {
        let [a, b] = self.over;
        if self.alike < KIN {
            Stands::Apart
        } else if a.max(b) < HARDLY {
            Stands::Neither
        } else if b <= NOTHING_OVER * a {
            Stands::Over
        } else if a <= NOTHING_OVER * b {
            Stands::Under
        } else {
            Stands::Both
        }
    }

    fn is_kin(&self) -> bool {
        self.alike >= KIN
    }

    /// Whether the first has all that is in the second.
    fn has_all(&self) -> bool {
        self.alike >= TWIN && self.over[0].max(self.over[1]) < HARDLY / 5.0 && self.longer > -SAME_LENGTH
    }

    fn is_longer(&self) -> bool {
        self.longer >= SAME_LENGTH
    }
}

/// How much of `a` isn't in `b`, and of `b` not in `a`, by the moment and the band. They have to start together.
fn over(a: &[[f32; NB]], b: &[[f32; NB]]) -> [f64; 2] {
    type Bands = [f64; NB];
    let powers = |t: &[[f32; NB]]| -> Vec<Bands> { t.iter().map(|f| f.map(f64::from)).collect() };
    let (a, b) = (powers(a), powers(b));
    let sum = |f: &Bands| f.iter().sum::<f64>();
    let both: Vec<f64> = a.iter().zip(&b).map(|(a, b)| sum(a).min(sum(b))).collect();
    if both.is_empty() {
        return [0.0; 2];
    }
    let least = percentile(&both, 95.0) * 1e-3;
    // How differently each moment is spread over the bands, whatever the level.
    let mut all: Vec<(f64, &Bands, &Bands)> = a
        .iter()
        .zip(&b)
        .zip(&both)
        .filter(|(_, both)| **both > least)
        .map(|((a, b), _)| {
            let (sa, sb) = (sum(a), sum(b));
            (a.iter().zip(b).map(|(x, y)| (x / sa - y / sb).abs()).sum(), a, b)
        })
        .collect();
    all.sort_by(|x, y| x.0.total_cmp(&y.0));
    let same = &all[..all.len() / 4];
    if same.is_empty() {
        return [0.0; 2];
    }
    // Two masters differ all through. What counts is against the quarter in which the two differ least, where nobody sings.
    let usual: Bands = std::array::from_fn(|k| median(&same.iter().map(|(_, a, b)| db(a[k]) - db(b[k])).collect::<Vec<_>>()));
    let usual_gain = usual.map(|u| 10f64.powf(u / 10.0));
    let (mut counts, mut of) = ([0usize; 2], 0usize);
    for (_, a, b) in &all {
        let b: Bands = std::array::from_fn(|k| b[k] * usual_gain[k]);
        let least = 1e-2 * sum(a).max(sum(&b));
        let there = |k: &usize| a[*k].max(b[*k]) > least;
        let apart: Vec<(usize, f64)> = (0..NB).filter(there).map(|k| (k, db(a[k]) - db(b[k]))).collect();
        let most = apart.iter().map(|x| x.1).fold(f64::NEG_INFINITY, f64::max);
        let fewest = apart.iter().map(|x| x.1).fold(f64::INFINITY, f64::min);
        // All bands up or down by the same is a fade, not a singer.
        if most - fewest < 6.0 && (most + fewest).abs() > 6.0 {
            continue;
        }
        // From 300 Hz to 8 kHz, where a voice is and a bass isn't.
        for (_, d) in apart.iter().filter(|(k, _)| (NB / 4..3 * NB / 4 + 2).contains(k)) {
            of += 1;
            counts[0] += usize::from(*d > LOUDER);
            counts[1] += usize::from(*d < -LOUDER);
        }
    }
    counts.map(|n| n as f64 / of.max(1) as f64)
}

/// A file to be sorted.
#[derive(Clone, Copy)]
pub struct Piece<'a> {
    pub name: &'a str,
    pub heard: &'a Heard,
    /// What you said it is.
    pub said: Option<Is>,
}

/// Where one file goes.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Placed {
    /// None while nobody can tell, and for a file that has no place.
    pub is: Option<Is>,
    pub by: Option<By>,
    pub says: &'static str,
    /// Why no song should be made with it.
    pub wrong: Option<&'static str>,
}

/// One answer to a question: that this file, by its number, is this.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Choice {
    pub file: usize,
    pub is: Is,
    /// What to call it if the choices are about one file. Otherwise its name says which one it is.
    pub text: Option<&'static str>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Question {
    pub text: &'static str,
    pub choices: Vec<Choice>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Sorted {
    pub files: Vec<Placed>,
    pub ask: Option<Question>,
    /// What a cover still needs.
    pub missing: Vec<Is>,
    pub says: String,
    /// What is wrong with the original and its off-vocal.
    pub wrong: Option<Wrong>,
}

/// What `separate` would find out about an original and its off-vocal, and what is wrong with the two.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Laid {
    pub lag: isize,
    pub corr: f64,
    pub wrong: Option<Wrong>,
}

const NEEDED: [Is; 3] = [Is::Original, Is::OffVocal, Is::You];
/// A file can be any of these, or have no place.
const ALL: [Option<Is>; 6] = [
    Some(Is::Original),
    Some(Is::OffVocal),
    Some(Is::You),
    Some(Is::Singer),
    Some(Is::Cover),
    None,
];
/// No more files than this can be sorted.
pub const MOST: usize = 4;

type Places = Vec<Option<Is>>;

/// The files as they are, and how each two stand to each other.
struct Table<'a> {
    pieces: &'a [Piece<'a>],
    likes: Vec<Like>,
    pairs: Vec<Vec<Pair>>,
}

impl<'a> Table<'a> {
    fn new(pieces: &'a [Piece<'a>], pairs: Vec<Vec<Pair>>) -> Table<'a> {
        let alone: Vec<Like> = pieces.iter().map(|piece| piece.heard.like()).collect();
        // What has a singer over a file that isn't a voice has that file's music in it too, however quiet.
        let has_music = |i: usize| (0..pieces.len()).any(|j| alone[j] != Like::Voice && pairs[i][j].stands() == Stands::Over);
        let like = |i: usize| match alone[i] {
            Like::Voice if has_music(i) => Like::Either,
            like => like,
        };
        let likes = (0..pieces.len()).map(like).collect();
        Table { pieces, likes, pairs }
    }

    /// Whether this file is hardly the off-vocal of that song. The bass stays when the singer goes, the music doesn't wait for long where
    /// the song goes on, and it falls no deeper than the song.
    fn is_hollow(&self, song: usize, file: usize) -> bool {
        let [song, file] = [song, file].map(|i| self.pieces[i].heard);
        let is_bare = if song.bass > THIN {
            file.bass < song.bass - 3.0
        } else {
            file.still - song.still - (file.seconds - song.seconds).max(0.0) > 0.1 * song.seconds
        };
        is_bare || file.falls - song.falls > 6.0
    }

    /// How badly the files fit these places: nothing for an original, its off-vocal and a voice. Every place is weighed against what
    /// has to be true of it, so that a new kind of file is a new line here and not another way through.
    fn cost(&self, places: &[Option<Is>]) -> u32 {
        let alone: u32 = places
            .iter()
            .zip(self.pieces.iter().zip(&self.likes))
            .map(|(place, (piece, like))| {
                let is_said = piece.said.is_some();
                match (place, like) {
                    _ if is_said => 0,
                    (None, _) => 5,
                    (Some(Is::Original | Is::OffVocal), Like::Voice) | (Some(Is::You), Like::Music) => 7,
                    (Some(Is::Cover), Like::Voice) | (Some(Is::Singer), Like::Music) => 8,
                    // As much more for one as for the other, so that whose voice it is stays open.
                    (Some(Is::Singer), Like::Either) => 2,
                    (Some(Is::You), Like::Either) | (Some(Is::Cover | Is::Singer), _) => 1,
                    _ => 0,
                }
            })
            .sum();
        let singer_of_nothing = places.contains(&Some(Is::Singer)) && !places.contains(&Some(Is::Original));
        let mut cost = alone + if singer_of_nothing { 10 } else { 0 } + if self.is_their_music(places) { 3 } else { 0 };
        for (i, a) in places.iter().enumerate() {
            for (j, b) in places.iter().enumerate() {
                if i != j {
                    cost += self.between((i, *a), (j, *b));
                }
            }
        }
        cost
    }

    /// Whether the singer alone is rather the off-vocal here: it is in the song and never falls silent as a voice does, what has the
    /// place of the off-vocal is other music, and nothing is your voice, which that may be in a noisy room. What you say counts more.
    fn is_their_music(&self, places: &[Option<Is>]) -> bool {
        let at = |is: Is| places.iter().position(|place| *place == Some(is));
        let Some(((song, singer), music)) = at(Is::Original).zip(at(Is::Singer)).zip(at(Is::OffVocal)) else {
            return false;
        };
        let is_said = [singer, music].into_iter().any(|file| self.pieces[file].said.is_some());
        let is_other = self.pairs[song][singer].is_kin() && !self.pairs[song][music].is_kin();
        !is_said && is_other && at(Is::You).is_none() && self.pieces[singer].heard.never_rests()
    }

    /// The same for two files. Each two places have one line, whichever comes first.
    fn between(&self, (i, a): (usize, Option<Is>), (j, b): (usize, Option<Is>)) -> u32 {
        use Stands::{Apart, Both, Neither, Over, Under};
        let pair = self.pairs[i][j];
        let is_kin = pair.is_kin();
        let if_kin = |cost| if is_kin { cost } else { 0 };
        let said = self.pieces[i].said.is_some() || self.pieces[j].said.is_some();
        // Every voice falls deeper than the music.
        let shallow = u32::from(self.pieces[j].heard.depth - self.pieces[i].heard.falls < 8.0);
        let hollow = if self.is_hollow(i, j) { 2 } else { 0 };
        let Some(a) = a else {
            return match b {
                Some(Is::Original) => u32::from(pair.stands() == Over),
                // An off-vocal has no voice in it that is here alone.
                Some(Is::OffVocal) if self.likes[i] == Like::Voice => if_kin(10),
                // Of two files with the same music, and a singer in one of them, both have a place.
                Some(Is::OffVocal) => 3 * u32::from(matches!(pair.stands(), Over | Under)),
                // What is alike with a file that has no place is of another song.
                Some(Is::You) => if_kin(10),
                _ => 0,
            };
        };
        match (a, b) {
            (Is::Original, Some(Is::OffVocal)) => {
                let sound = match pair.stands() {
                    Over => hollow,
                    Apart | Neither => 2,
                    // Two singers, or an off-vocal with voices of its own.
                    Both => 1,
                    Under => 12,
                };
                // What you say of one of them counts more, and the sound still tells which other one goes with it.
                if said { sound.min(2) } else { sound }
            }
            (Is::Original | Is::OffVocal, Some(Is::You)) => if_kin(10) + shallow,
            (Is::Original, Some(Is::Singer)) => match pair.stands() {
                Over | Neither | Both => shallow,
                // The music is missing in the singer alone, and not the other way round.
                Apart | Under => 10 + shallow,
            },
            (Is::OffVocal, Some(Is::Singer)) => if_kin(6) + shallow,
            // The same line sung by the same person can be alike.
            (Is::You, Some(Is::Singer)) => if_kin(1),
            (Is::Original, Some(Is::Cover)) => match pair.stands() {
                Both => 0,
                // Two quiet singers, or a singer that nobody hears.
                Neither => 1,
                // The louder the two singers are, the less alike it is.
                Apart => 3,
                Over | Under => 5,
            },
            (Is::Cover, Some(Is::OffVocal)) => match pair.stands() {
                Over => hollow,
                Neither => 2,
                Both | Apart => 6,
                Under => 12,
            },
            (Is::Cover, Some(Is::You)) => shallow,
            (Is::Cover, Some(Is::Singer)) => if_kin(6),
            _ => 0,
        }
    }

    /// Every way to place the files that fits their sound the best.
    fn best(&self) -> Vec<Places> {
        let n = self.pieces.len();
        let mut best: (u32, Vec<Places>) = (u32::MAX, Vec::new());
        for which in 0..ALL.len().pow(n as u32) {
            let places: Places = (0..n).map(|i| ALL[which / ALL.len().pow(i as u32) % ALL.len()]).collect();
            let is_twice = |i: usize| places[i].is_some() && places[..i].contains(&places[i]);
            let is_against = |i: usize| self.pieces[i].said.is_some_and(|said| places[i] != Some(said));
            if (0..n).any(|i| is_twice(i) || is_against(i)) {
                continue;
            }
            let cost = self.cost(&places);
            if cost < best.0 {
                best = (cost, Vec::new());
            }
            if cost == best.0 {
                best.1.push(places);
            }
        }
        best.1
    }
}

/// Words in a name that say there is no singer in it, and that there is one. A cover is not asked for by its name: many an original is
/// called one.
const WITHOUT: [&str; 16] = [
    "off vocal",
    "offvocal",
    "off vo",
    "instrumental",
    "inst",
    "karaoke",
    "minus one",
    "no vocal",
    "no vocals",
    "without vocal",
    "without vocals",
    "no voice",
    "backing track",
    "カラオケ",
    "オフボーカル",
    "インスト",
];
const WITH: [&str; 2] = ["original", "official"];

/// Whether this word is in the name.
fn has(name: &str, word: &str) -> bool {
    // A Mac may write ボ as two letters.
    let name = name.to_lowercase().replace("ホ\u{3099}", "ボ");
    let words: Vec<&str> = name.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let name = format!(" {} ", words.join(" "));
    // Japanese is written without spaces.
    if word.is_ascii() {
        name.contains(&format!(" {word} "))
    } else {
        name.contains(word)
    }
}

/// Whether the name of each file says that a singer is in it, or that none is.
fn named(pieces: &[Piece]) -> Vec<Option<bool>> {
    let songs: Vec<&Piece> = pieces.iter().filter(|piece| piece.heard.like() != Like::Voice).collect();
    // A word that all of the songs have is what the song is called.
    let tells = |word: &&&str| songs.len() < 2 || !songs.iter().all(|piece| has(piece.name, word));
    let [without, with] = [&WITHOUT[..], &WITH[..]].map(|words| words.iter().filter(tells).collect::<Vec<_>>());
    let of = |piece: &Piece| {
        if without.iter().any(|word| has(piece.name, word)) {
            Some(false)
        } else {
            with.iter().any(|word| has(piece.name, word)).then_some(true)
        }
    };
    pieces.iter().map(of).collect()
}

/// Of ways that fit the sound equally well, those that fit the names best.
fn by_name(pieces: &[Piece], ways: &[Places]) -> Vec<Places> {
    let named = named(pieces);
    let fits = |places: &Places| -> i32 {
        let each = places.iter().zip(&named).map(|(place, named)| match (place, named) {
            (Some(Is::OffVocal), Some(false)) | (Some(Is::Original), Some(true)) => 1,
            (Some(Is::Original | Is::Cover), Some(false)) | (Some(Is::OffVocal), Some(true)) => -1,
            _ => 0,
        });
        each.sum()
    };
    let most = ways.iter().map(fits).max();
    ways.iter().filter(|places| Some(fits(places)) == most).cloned().collect()
}

/// Sorts up to `MOST` files. `pair` says how the second of two stands to the first, which always comes before it.
pub fn sort(pieces: &[Piece], pair: impl Fn(usize, usize) -> Pair) -> Sorted {
    let n = pieces.len().min(MOST);
    let pair = |i: usize, j: usize| match i.cmp(&j) {
        Ordering::Less => pair(i, j),
        Ordering::Equal => Pair::default(),
        Ordering::Greater => pair(j, i).turned(),
    };
    // Of two that are the same the longer one counts, whichever comes first.
    let copy_of = |j: usize| {
        let is_copy = |&i: &usize| pair(i, j).has_all() && (i < j || pair(i, j).is_longer());
        (0..n).find(is_copy).map(|i| pair(i, j))
    };
    let nothing = |i: usize| match copy_of(i) {
        _ if pieces[i].heard.nothing().is_some() => pieces[i].heard.nothing(),
        Some(pair) if pair.is_longer() => Some("a piece of another file"),
        Some(_) => Some("the same file once more"),
        None => None,
    };
    let own: Vec<usize> = (0..n).filter(|&i| nothing(i).is_none()).collect();
    let kept: Vec<Piece> = own.iter().map(|&i| pieces[i]).collect();
    let pairs = own.iter().map(|&i| own.iter().map(|&j| pair(i, j)).collect());
    let table = Table::new(&kept, pairs.collect());
    let sounds = table.best();
    let ways = by_name(table.pieces, &sounds);
    // Each file's place, if all ways agree on it.
    let agreed = |ways: &[Places], at: usize| ways.iter().all(|w| w[at] == ways[0][at]).then(|| ways[0][at]);
    let at = |is: Is| (0..own.len()).find(|&at| agreed(&ways, at) == Some(Some(is)));
    let wrong = at(Is::Original).zip(at(Is::OffVocal)).and_then(|(o, m)| table.pairs[o][m].wrong());
    // All of the singer is heard in the original, so a preview of it says little about the rest of the song.
    let is_piece = at(Is::Original).zip(at(Is::OffVocal)).is_some_and(|(o, m)| {
        let [song, music] = [o, m].map(|file| table.pieces[file].heard.seconds);
        table.pairs[o][m].is_kin() && song < PIECE * music
    });
    // What is wrong with a file as your voice.
    let not_alone = |file: usize| {
        let piece = &table.pieces[file];
        let to = |is| at(is).map(|other| table.pairs[file][other]);
        let leaks = [Is::Original, Is::OffVocal]
            .into_iter()
            .filter_map(to)
            .any(|pair| pair.corr >= LEAKS);
        if table.likes[file] == Like::Music || to(Is::OffVocal).is_some_and(|pair| pair.is_kin()) {
            Some(MIXED)
        } else {
            (piece.said.is_none() && piece.heard.never_rests() && !leaks).then_some(RESTLESS)
        }
    };

    // Something else in the place of your voice.
    let is_other = |file: usize| {
        let is_kin = [Is::Original, Is::OffVocal]
            .into_iter()
            .filter_map(&at)
            .any(|other| table.pairs[file][other].is_kin());
        at(Is::You).is_none() && table.pieces[file].heard.never_rests() && !is_kin
    };

    let open: Vec<usize> = (0..own.len()).filter(|&at| agreed(&ways, at).is_none()).collect();
    let missing: Vec<Is> = NEEDED.into_iter().filter(|&is| at(is).is_none()).collect();
    // Two songs with nothing in common stay as they are, whatever comes. Any other file is told by the ones that are still to come.
    let could = |at: usize, is: Is| ways.iter().any(|w| w[at] == Some(is));
    let has_place = |at: usize| ways.iter().all(|w| w[at].is_some_and(|is| NEEDED.contains(&is)));
    let told_later = open.len() == 1 || open.iter().any(|&at| could(at, Is::You));
    let waits = !open.is_empty() && own.len() < NEEDED.len() && told_later && open.iter().all(|&at| has_place(at));
    let ask = (!open.is_empty() && !waits).then(|| question(&own, &ways, &open));
    let files = (0..n)
        .map(|i| {
            let nowhere = |says| Placed {
                is: None,
                by: None,
                says,
                wrong: None,
            };
            let Some(at) = own.iter().position(|&own| own == i) else {
                return nowhere(nothing(i).unwrap_or_default());
            };
            match agreed(&ways, at) {
                None if waits => nowhere("the next file tells what this one is"),
                None => nowhere("meek can't tell what this one is"),
                Some(None) if is_other(at) => nowhere("this sounds like other music, and not like a voice alone"),
                Some(None) => nowhere("this one has no place in your cover"),
                Some(Some(is)) => {
                    let by = if pieces[i].said.is_some() {
                        By::You
                    } else if agreed(&sounds, at).is_some() {
                        By::Sound
                    } else {
                        By::Name
                    };
                    let like = pieces[i].heard.like();
                    Placed {
                        is: Some(is),
                        by: Some(by),
                        says: words(is, by, like),
                        wrong: match is {
                            Is::Original => is_piece.then_some("this is only a piece of the song, and the off-vocal is all of it"),
                            Is::OffVocal => wrong.map(|wrong| match wrong {
                                Wrong::Strangers => "this is other music than the original's",
                                Wrong::Swapped => "the singer is in this one, and not in the original",
                                Wrong::Twins => "this is the same recording as the original",
                            }),
                            Is::You => not_alone(at),
                            _ => None,
                        },
                    }
                }
            }
        })
        .collect();
    let says = match (&ask, wrong) {
        (Some(ask), _) => ask.text.into(),
        (None, Some(Wrong::Strangers)) => "the off-vocal doesn't fit".into(),
        (None, Some(Wrong::Swapped)) => "the original and the off-vocal look swapped".into(),
        (None, Some(Wrong::Twins)) => "the original and the off-vocal are the same recording".into(),
        (None, None) if is_piece => "the original is too short".into(),
        (None, None) if waits && at(Is::You).is_none() => match NEEDED.len() - own.len() {
            1 => "one more file is missing".into(),
            _ => "two more files are missing".into(),
        },
        (None, None) if waits => "only the original or its off-vocal is missing".into(),
        (None, None) if missing.is_empty() && at(Is::You).and_then(not_alone).is_some() => "your voice doesn't fit".into(),
        (None, None) => needs(&missing),
    };
    Sorted {
        files,
        ask,
        missing,
        says,
        wrong,
    }
}

impl Sorted {
    /// Somebody has gone on with this original and this off-vocal before, whatever is wrong with them.
    pub fn accept(&mut self) {
        self.wrong = None;
        let songs = |one: &&mut Placed| matches!(one.is, Some(Is::Original | Is::OffVocal));
        self.files.iter_mut().filter(songs).for_each(|one| one.wrong = None);
        if self.ask.is_none() && self.files.iter().all(|one| one.wrong.is_none()) {
            self.says = needs(&self.missing);
        }
    }
}

const MIXED: &str = "the music is in it too. use the recording of your voice alone";
const RESTLESS: &str = "this never falls silent, as a voice alone does. is it the right file?";

fn words(is: Is, by: By, like: Like) -> &'static str {
    match (is, by) {
        (_, By::You) => "you said so",
        (Is::Original, By::Sound) => "the singer is in this one",
        (Is::Original, By::Name) => "the singer is in this one, by its name",
        (Is::OffVocal, By::Sound) => "the same music, without the singer",
        (Is::OffVocal, By::Name) => "music without a singer, by its name",
        (Is::You, _) if like == Like::Voice => "a voice alone",
        (Is::You, _) => "none of the songs, so it has to be you",
        (Is::Singer, _) => "the original singer alone",
        (Is::Cover, _) => MIXED,
    }
}

fn needs(missing: &[Is]) -> String {
    let name = |is: &Is| match is {
        Is::Original => "the original",
        Is::OffVocal => "the off-vocal",
        _ => "your voice",
    };
    match missing {
        [] => "all three are here".into(),
        [one] => format!("only {} is missing", name(one)),
        [one, two] => format!("{} and {} are missing", name(one), name(two)),
        _ => "all three are missing".into(),
    }
}

/// What to ask, so that the answer leaves fewer ways.
fn question(own: &[usize], ways: &[Places], open: &[usize]) -> Question {
    let could = |at: usize, is: Is| ways.iter().any(|w| w[at] == Some(is));
    let about = |at: usize, text: &'static str, all: &[(Is, &'static str)]| {
        // Where no file is the music for sure, this one may be, even if it doesn't sound like it.
        let has_music = ways.iter().all(|w| w.contains(&Some(Is::OffVocal)));
        let choices = all.iter().filter(|(is, _)| could(at, *is) || (*is == Is::OffVocal && !has_music));
        let choices = choices.map(|&(is, text)| Choice {
            file: own[at],
            is,
            text: Some(text),
        });
        Question {
            text,
            choices: choices.collect(),
        }
    };
    // One voice that is in the song with a singer: yours, if that one is your cover.
    if let Some(&voice) = open.iter().find(|&&at| could(at, Is::Singer) && could(at, Is::You)) {
        let all = [
            (Is::You, "mine"),
            (Is::Singer, "the original singer's"),
            (Is::OffVocal, "nobody's, it is the music"),
        ];
        return about(voice, "whose voice is this?", &all);
    }
    let asks = [
        (Is::Cover, "which one is you?"),
        (Is::Original, "which one is the original?"),
        (Is::OffVocal, "which one did you sing over?"),
        (Is::You, "which one is you?"),
    ];
    let of = |is: Is| -> Vec<Choice> {
        let could = open.iter().filter(|&&at| could(at, is));
        could
            .map(|&at| Choice {
                file: own[at],
                is,
                text: None,
            })
            .collect()
    };
    // Once your voice is there, a cover beside it is no answer to which one is you.
    let has_you = ways.iter().all(|w| w.contains(&Some(Is::You)));
    let is_open = |is: Is| of(is).len() > 1 && !(is == Is::Cover && has_you);
    if let Some((is, text)) = asks.into_iter().find(|(is, _)| is_open(*is)) {
        return Question { text, choices: of(is) };
    }
    let all = [
        (Is::Original, "the original"),
        (Is::OffVocal, "the music, without a singer"),
        (Is::You, "my voice"),
        (Is::Singer, "the original singer's voice"),
        (Is::Cover, "my cover, with the music in it"),
    ];
    about(open[0], "what is this one?", &all)
}

impl Pair {
    /// What is wrong with the first as an original and the second as its off-vocal.
    fn wrong(&self) -> Option<Wrong> {
        match self.stands() {
            Stands::Apart => Some(Wrong::Strangers),
            Stands::Under => Some(Wrong::Swapped),
            _ => None,
        }
    }

    /// What adding the song needs of the two, the off-vocal being the first.
    pub fn laid(&self) -> Laid {
        Laid {
            lag: self.lag,
            corr: self.corr,
            wrong: self.turned().wrong(),
        }
    }
}
