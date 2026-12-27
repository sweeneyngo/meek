//! Which of some files is the original, its off-vocal and your voice, in any order: by how they sound, and by their names only where
//! that leaves it open. Where neither tells, it asks. It gets sound and names and never a file, so that the program and the browser can
//! both use it.

use serde::{Deserialize, Serialize};

use crate::align::align_to;
use crate::dsp::{Audio, FPS, NB};
use crate::features::{Track, track};
use crate::files::{KIN, Wrong, alike};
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
    silent: bool,
    /// The share of it that is a rest, from its first sound to its last, and how many rests a minute has.
    rests: f64,
    pauses: f64,
    /// How far its quiet tenth is under its loud moments, in dB. A voice falls silent, music hardly does.
    depth: f64,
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
        let sum = |v: &[f32]| v.iter().map(|&v| f64::from(v)).sum::<f64>();
        let least = 10f64.powf((top - 15.0) / 10.0);
        let loud = x.bands.iter().zip(&x.k).filter(|(_, k)| f64::from(**k) > least);
        let bass: Vec<f64> = loud.map(|(b, _)| db(sum(&b[..2])) - db(sum(b))).collect();
        Heard {
            silent: bass.is_empty() || top < NOTHING,
            rests: within.iter().filter(|l| rest(l)).count() as f64 / within.len().max(1) as f64,
            pauses: pauses as f64 * 60.0 * FPS / (within.len().max(1) * STEP) as f64,
            depth: top - percentile(&all, 10.0),
            bass: if bass.is_empty() { 0.0 } else { median(&bass) },
        }
    }

    pub fn is_silent(&self) -> bool {
        self.silent
    }

    /// A voice alone falls silent between its lines and has no bass. The voices tried rest 8 times a minute and more, all music at most
    /// once. What is neither for sure is only told by the files beside it.
    fn like(&self) -> Like {
        if self.pauses >= 3.0 && self.rests >= 0.02 && self.depth >= 30.0 && self.bass < -16.0 {
            Like::Voice
        } else if self.pauses < 2.0 && (self.depth < 14.0 || (self.depth < 25.0 && self.bass > -16.0)) {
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

impl Pair {
    /// Lays the second on top of the first.
    pub fn of((a, ta): (&Audio, &Track), b: &Audio) -> Pair {
        // Without any overlap they have nothing in common.
        let Ok(laid) = align_to(a, &ta.k, b, true) else {
            return Pair::default();
        };
        let alike = alike(a, &laid.audio);
        let over = if alike < KIN {
            [0.0; 2]
        } else {
            over(ta, &track(&laid.audio, false))
        };
        Pair {
            alike,
            over,
            lag: laid.lag,
            corr: laid.corr,
        }
    }

    /// The same with the first laid on top of the second.
    #[must_use]
    pub fn turned(self) -> Pair {
        Pair {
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

    fn is_twin(&self) -> bool {
        self.alike >= TWIN && self.over[0].max(self.over[1]) < HARDLY / 5.0
    }
}

/// How much of `a` isn't in `b`, and of `b` not in `a`, by the moment and the band. They have to start together.
fn over(a: &Track, b: &Track) -> [f64; 2] {
    type Bands = [f64; NB];
    let powers = |t: &Track| -> Vec<Bands> { t.bands.iter().map(|f| f.map(f64::from)).collect() };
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
    pairs: Vec<Vec<Pair>>,
}

impl Table<'_> {
    /// How badly the files fit these places: nothing for an original, its off-vocal and a voice. Every place is weighed against what
    /// has to be true of it, so that a new kind of file is a new line here and not another way through.
    fn cost(&self, places: &[Option<Is>]) -> u32 {
        let alone: u32 = places
            .iter()
            .zip(self.pieces)
            .map(|(place, piece)| {
                let like = piece.heard.like();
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
        let mut cost = alone + if singer_of_nothing { 10 } else { 0 };
        for (i, a) in places.iter().enumerate() {
            for (j, b) in places.iter().enumerate() {
                if i != j {
                    cost += self.between((i, *a), (j, *b));
                }
            }
        }
        cost
    }

    /// The same for two files. Each two places have one line, whichever comes first.
    fn between(&self, (i, a): (usize, Option<Is>), (j, b): (usize, Option<Is>)) -> u32 {
        use Stands::{Apart, Both, Neither, Over, Under};
        let pair = self.pairs[i][j];
        let is_kin = pair.is_kin();
        let if_kin = |cost| if is_kin { cost } else { 0 };
        let said = self.pieces[i].said.is_some() || self.pieces[j].said.is_some();
        let deeper = self.pieces[j].heard.depth - self.pieces[i].heard.depth;
        // Every voice falls deeper than the music, and hardly an off-vocal falls deeper than the song it is of.
        let shallow = u32::from(deeper < 8.0);
        let hollow = if deeper > 6.0 { 2 } else { 0 };
        let Some(a) = a else {
            return u32::from(b == Some(Is::Original) && pair.stands() == Over);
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
                if said { 0 } else { sound }
            }
            (Is::Original | Is::OffVocal, Some(Is::You)) => if_kin(10) + shallow,
            (Is::Original, Some(Is::Singer)) => 10 - if_kin(10) + shallow,
            (Is::OffVocal, Some(Is::Singer)) => if_kin(6) + shallow,
            // The same line sung by the same person can be alike.
            (Is::You, Some(Is::Singer)) => if_kin(1),
            (Is::Original, Some(Is::Cover)) => match pair.stands() {
                Both => 0,
                Over | Under | Neither => 5,
                Apart => 6,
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

/// Whether the name says that a singer is in it, or that none is.
fn named(name: &str) -> Option<bool> {
    // A Mac may write ボ as two letters.
    let name = name.to_lowercase().replace("ホ\u{3099}", "ボ");
    let words: Vec<&str> = name.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let name = format!(" {} ", words.join(" "));
    // Japanese is written without spaces.
    let has = |word: &&str| {
        if word.is_ascii() {
            name.contains(&format!(" {word} "))
        } else {
            name.contains(*word)
        }
    };
    if WITHOUT.iter().any(has) {
        Some(false)
    } else {
        WITH.iter().any(has).then_some(true)
    }
}

/// Of ways that fit the sound equally well, those that fit the names best.
fn by_name(pieces: &[Piece], ways: &[Places]) -> Vec<Places> {
    let fits = |places: &Places| -> i32 {
        let each = places.iter().zip(pieces).map(|(place, piece)| match (place, named(piece.name)) {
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
    let twin = |j: usize| (0..j).find(|&i| pair(i, j).is_twin());
    // Those that are there for the first time, and have something in them.
    let own: Vec<usize> = (0..n).filter(|&i| !pieces[i].heard.silent && twin(i).is_none()).collect();
    let table = Table {
        pieces: &own.iter().map(|&i| pieces[i]).collect::<Vec<_>>(),
        pairs: own
            .iter()
            .map(|&i| {
                own.iter()
                    .map(|&j| match i.cmp(&j) {
                        std::cmp::Ordering::Less => pair(i, j),
                        std::cmp::Ordering::Equal => Pair::default(),
                        std::cmp::Ordering::Greater => pair(j, i).turned(),
                    })
                    .collect()
            })
            .collect(),
    };
    let sounds = table.best();
    let ways = by_name(table.pieces, &sounds);
    // Each file's place, if all ways agree on it.
    let agreed = |ways: &[Places], at: usize| ways.iter().all(|w| w[at] == ways[0][at]).then(|| ways[0][at]);
    let at = |is: Is| (0..own.len()).find(|&at| agreed(&ways, at) == Some(Some(is)));
    let wrong = at(Is::Original).zip(at(Is::OffVocal)).and_then(|(o, m)| table.pairs[o][m].wrong());
    let is_mixed = |file: usize| {
        let has_music = |is| at(is).is_some_and(|other| table.pairs[file][other].is_kin());
        table.pieces[file].heard.like() == Like::Music || has_music(Is::OffVocal)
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
                return nowhere(if pieces[i].heard.silent {
                    "there is no sound in it"
                } else {
                    "the same file once more"
                });
            };
            match agreed(&ways, at) {
                None if waits => nowhere("the next file tells what this one is"),
                None => nowhere("meek can't tell what this one is"),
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
                            Is::OffVocal => wrong.map(|wrong| match wrong {
                                Wrong::Strangers => "this is other music than the original's",
                                Wrong::Swapped => "the singer is in this one, and not in the original",
                                Wrong::Twins => "this is the same recording as the original",
                            }),
                            Is::You if is_mixed(at) => Some(MIXED),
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
        (None, Some(Wrong::Twins)) => "the original and the off-vocal are one recording".into(),
        (None, None) if waits && at(Is::You).is_none() => match NEEDED.len() - own.len() {
            1 => "one more file is missing".into(),
            _ => "two more files are missing".into(),
        },
        (None, None) if waits => "only the original or its off-vocal is missing".into(),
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

const MIXED: &str = "the music is in it too. use the recording of your voice alone";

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
        let choices = all.iter().filter(|(is, _)| could(at, *is));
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
        (Is::Original, "which one has the singer in it?"),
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
    if let Some((is, text)) = asks.into_iter().find(|(is, _)| of(*is).len() > 1) {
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
            Stands::Neither => Some(Wrong::Twins),
            Stands::Over | Stands::Both => None,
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
