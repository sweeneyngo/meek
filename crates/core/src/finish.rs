//! A finished song: the match, the sound of it, the last step, and what whoever sang it should know. It asks for no file, so the
//! command, the server and the page can all have the same song from it.

use serde::{Deserialize, Serialize};

use crate::by_part::CLEAR;
use crate::careful::Guess;
use crate::chain::{Block, Chain, Does, Fader};
use crate::compare::{Report, Row, Status};
use crate::dsp::{Audio, HOP, SR};
use crate::features::Profile;
use crate::fmt::{clock, num, signed};
use crate::mixer::{Rig, Take};
use crate::music::{MOST, Music};
use crate::parts::Odd;
use crate::recipe::Unit;
use crate::sound::{MS, Voice, amp, sound};
use crate::take::{Aside, Found, hush};
use crate::unheard::unheard;
use crate::words::Words;

/// From here on it is said that a take is late or early all through, in milliseconds.
const LATE_MS: isize = 20;
/// A vocal this much like the off-vocal has it inside. One without music is next to 0, a whole mix at 0.7.
const MIXED: f64 = 0.3;
/// Noise less than this far under the voice can be heard under the words, in dB. A guess, until somebody has listened.
const NOISY: f64 = 35.0;
/// An EQ that goes further than this, in dB, follows the other singer's voice more than their mix.
const FAR: f64 = 8.0;
/// A song that ends this much under the original's loudness is said to be quieter, in LU.
const QUIETER: f64 = 0.3;
/// A voice that is off by this much at a usual moment is named, in dB.
const OFF: f64 = 1.0;
/// Nobody reads more lines than this beside a song.
const LINES: usize = 8;
/// An off-vocal or a word that is turned by less than this, in dB, sounds the same on the page.
const SAME: f32 = 0.5;

/// What a song is made of. `rig` and `vocal` are the same take, at its place in the song.
pub struct Wanted<'a> {
    pub rig: &'a Rig,
    pub vocal: &'a Audio,
    pub inst: &'a Audio,
    /// How loud the off-vocal is in the original, and how loud the song is to be, in LUFS.
    pub music: &'a Music,
    pub goal: f64,
    /// Blocks that are locked or off stay as they are here, and all others are found.
    pub chain: Chain,
    pub yours: Yours,
    pub file: &'a Found,
}

/// What a person has set of how loud their voice is. The fader has two things in one block, and what is `None` is found. No moves at
/// all are moves too.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Yours {
    pub level: Option<f64>,
    pub moves: Option<Vec<[f64; 3]>>,
    /// Whether words that are much louder or quieter than their line stay so.
    pub as_sung: bool,
}

pub struct Done {
    pub song: Audio,
    /// The chain that the voice went through.
    pub chain: Chain,
    /// How loud the song is beside the original, in words.
    pub loud: String,
    /// What meek can't change, the worst first, and no more lines than anybody reads.
    pub says: Vec<Say>,
    /// What of the song a page doesn't play once a knob is turned.
    pub live: String,
    /// All that `says` is from, in the order it was found.
    pub all: Vec<Say>,
    /// Its loudness in LUFS, its highest peak in dB, and the most that the limiter took off, in dB.
    pub loudness: f64,
    pub peak: f64,
    pub limited: f64,
    /// The readings that are still not the original's, by the settings.
    pub off: Vec<String>,
    /// Whether the reverb is a guess, and so in none of them.
    pub is_guess: bool,
    /// What the off-vocal is turned by in dB, for every tenth of a second. The last value holds until the end.
    pub music: Vec<f32>,
}

/// One line. `line` is the command that shows it on the page. It only opens or goes somewhere, and changes nothing.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Say {
    pub text: String,
    pub line: Option<String>,
}

/// What a line is about, the worst first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum About {
    /// Nothing in it can sound right.
    Key,
    /// Something of the song isn't there, or is broken in the file.
    Lost,
    /// Something is in the recording that doesn't belong in it.
    Dirt,
    /// What was done to the take, or left.
    Place,
    Tone,
    Guess,
    /// Nothing is wrong, and it is still good to know.
    Fine,
}

type Line = (About, Say);

fn say(about: About, text: impl Into<String>, line: Option<&str>) -> Line {
    let (text, line) = (text.into(), line.map(String::from));
    (about, Say { text, line })
}

/// How a song is to be set. The rig is enough to find that, which takes about half of all the time, so whoever has yet to read the
/// sound can do so meanwhile.
pub struct Match {
    chain: Chain,
    guess: Option<Guess>,
    words: Words,
}

impl Match {
    pub fn find(rig: &Rig, chain: &Chain, yours: Yours) -> Result<Match, String> {
        chain.check()?;
        let (chain, guess) = rig.careful(chain)?;
        let (as_sung, by_hand) = (yours.as_sung, yours.moves.is_some() || !chain.fader.is_open());
        let chain = yours.kept(rig, chain)?;
        let words = if as_sung {
            Words::default()
        } else {
            evened(rig, chain.clone(), by_hand)
        };
        Ok(Match { chain, guess, words })
    }
}

pub fn finish(wanted: Wanted) -> Result<Done, String> {
    let found = Match::find(wanted.rig, &wanted.chain, wanted.yours.clone())?;
    finish_as(found, wanted)
}

/// The rest of `finish`, once it is found how the song is to be set.
pub fn finish_as(found: Match, wanted: Wanted) -> Result<Done, String> {
    let Match { chain, guess, words } = found;
    let Wanted {
        rig,
        vocal,
        inst,
        music,
        goal,
        file,
        ..
    } = wanted;
    let take = rig.evened(&chain, &words.gain);
    let mut gain = take.gain.clone();
    let hushed = hush(vocal, &rig.reference.spans, &mut gain);
    let lines = rig.lines();
    let fade = music.fade(&rig.original, &take.track.k, &lines);
    for (gain, by) in gain.chunks_mut(HOP / MS).zip(&fade) {
        gain.iter_mut().for_each(|gain| *gain *= amp(*by) as f32);
    }
    let voice = Voice {
        vocal,
        places: &rig.places(&chain),
        gain: &gain,
    };
    let mut sings = gain.clone();
    if file.leaks {
        // Music from headphones is no voice. It would hold the song's own down in the rests.
        rig.only_sung(&mut sings);
    }
    let sung: Vec<[usize; 3]> = lines.into_iter().filter(|(_, sung)| *sung).map(|(line, _)| line).collect();
    let made = || {
        let voice = sound(&[voice], inst.len());
        let mut level = music.under(vocal, &sings, &sung);
        let spare = music.moves.as_ref().filter(|moves| moves.dip < 0.0).map(|_| voice.clone());
        let mut done = crate::last::finish(voice, inst, &level, goal);
        if let (Some(voice), Some(less)) = (spare, music.pressed(vocal, &sings, &sung, &done.gain)) {
            level = less.under(vocal, &sings, &sung);
            done = crate::last::finish(voice, inst, &level, goal);
        }
        (done, level)
    };
    // What there is to say needs no sound, so nobody waits for it.
    let read = || {
        let bare = || rig.whole(&Chain::usual());
        rayon::join(bare, || still_off(rig, &chain, &take, guess.is_some()))
    };
    let ((done, level), (bare, off)) = rayon::join(made, read);
    let mut all = about(file, inst.len());
    all.extend(cant_save(&bare?, file, inst.len(), hushed));
    all.extend(too_far(&chain));
    all.extend(words.told.map(|at| {
        let at = clock(at);
        let text = format!("some words were much louder or quieter than their line. they are evened out, most at {at}");
        say(About::Place, text, Some(&format!("go {at}")))
    }));
    all.extend(flat(file));
    all.extend(guess.map(|guess| guessed(guess, rig, &chain)));
    if music.is_guess {
        let text = "the off-vocal hardly fits the original, so its level is a guess";
        all.push(say(About::Guess, text, None));
    }
    all.extend(own_in_parts(rig, &chain));
    if let Some(moves) = music.moves.as_ref().filter(|moves| moves.dip < 0.0) {
        let by = num(-moves.dip, 0);
        let text = if moves.dip <= -MOST {
            format!("the original turns its music down by more than {by} dB while they sing. yours goes down by {by}")
        } else {
            format!("the original turns its music down by {by} dB while they sing. yours does too")
        };
        all.push(say(About::Fine, text, None));
    }
    if !fade.is_empty() {
        all.push(say(About::Fine, "the original fades out at the end. yours does too", None));
    }

    let music: Vec<f32> = level.iter().step_by(SR / 10 / MS).map(|g| 20.0 * g.log10()).collect();
    let most = done.gain.iter().copied().fold(1.0, f32::min);
    let mut says = all.clone();
    says.sort_by_key(|(about, _)| *about);
    says.truncate(LINES);
    let bare = |lines: Vec<Line>| lines.into_iter().map(|(_, say)| say).collect();
    Ok(Done {
        loud: if is_quieter(done.loudness, goal) {
            format!(
                "{} dB quieter: any louder, and you would hear the limiter",
                num(goal - done.loudness, 1)
            )
        } else {
            "as loud as the original".into()
        },
        says: bare(says),
        all: bare(all),
        live: only_in_the_file(rig, &chain, &music, &words, hushed, !fade.is_empty()),
        off: off?,
        is_guess: guess.is_some(),
        limited: (20.0 * f64::from(most).log10()).abs(),
        loudness: done.loudness,
        peak: done.peak,
        song: done.song,
        chain,
        music,
    })
}

pub fn is_quieter(loudness: f64, goal: f64) -> bool {
    loudness < goal - QUIETER
}

impl Yours {
    /// `chain` with the fader where the person has it. A level that is still to be found is found with their moves in place.
    fn kept(self, rig: &Rig, mut chain: Chain) -> Result<Chain, String> {
        if !chain.fader.is_open() {
            return Ok(chain);
        }
        let Does::Fader(found) = chain.fader.does.clone() else {
            return Ok(chain);
        };
        let level = match (self.level, &self.moves) {
            (Some(level), _) => level,
            (None, None) => found.level,
            (None, Some(moves)) => {
                let moves = moves.clone();
                chain.fader.does = Does::Fader(Fader { level: 0.0, moves });
                // As near as a match brings it.
                let off = rig.whole(&chain)?.level;
                if off.abs() >= 0.5 { (-10.0 * off).round() / 10.0 } else { 0.0 }
            }
        };
        let moves = self.moves.unwrap_or(found.moves);
        chain.fader.does = Does::Fader(Fader { level, moves });
        Ok(chain)
    }
}

impl Found {
    /// Why no song is made of this take, if it isn't a voice alone that sings this song. `file` is what to call it.
    pub fn refused(&self, file: &str) -> Option<String> {
        if self.is_mixed() {
            return Some(format!(
                "the song's music is in {file}, and it would be in the finished song twice. render your voice alone."
            ));
        }
        self.nowhere
            .then(|| format!("{file} fits this song nowhere well. is it the right take?"))
    }

    pub fn is_mixed(&self) -> bool {
        self.music.is_some_and(|music| music > MIXED)
    }

    /// What there is to know before the readings of this take, which are made once it is in the middle and at its place in a song of
    /// `length` samples. `file` is what to call it.
    pub fn told(&self, file: &str, length: usize) -> Vec<String> {
        if !self.looked {
            return Vec::new();
        }
        let lines = about(self, length).into_iter().chain(clipped(self, length)).chain(flat(self));
        self.refused(file).into_iter().chain(lines.map(|(_, say)| say.text)).collect()
    }
}

/// What evens out the words of a voice behind `chain`. A word that you have turned yourself, `by_hand`, is meant so.
fn evened(rig: &Rig, mut chain: Chain, by_hand: bool) -> Words {
    if let (true, Does::Fader(fader)) = (by_hand, &mut chain.fader.does) {
        fader.moves.clear();
    }
    rig.words(&chain)
}

/// What was done to the take, and where it is in a song of `length` samples.
fn about(file: &Found, length: usize) -> Vec<Line> {
    if !file.looked {
        let text = "an older meek heard this take, and nobody looked whether it is clipped, on one side or cut off. drop it again to know";
        return vec![say(About::Dirt, text, Some("vocal"))];
    }
    let mut lines = Vec::new();
    lines.extend(file.key.map(|key| {
        // Nobody sings to a tenth, but a half of one matters. An octave more or less is the same key, so nobody knows which way it was.
        let by = |tones: f64| num(tones, 1).trim_end_matches(".0").to_string();
        let (one, other) = (by(key.abs()), by(12.0 - key.abs()));
        let tones = if one == "1" { "tone" } else { "tones" };
        let (way, back) = if key > 0.0 { ("higher", "lower") } else { ("lower", "higher") };
        let text = format!(
            "you sing in another key, so voice and music don't fit. the off-vocal would have to be {one} half {tones} {way}, or {other} {back}"
        );
        say(About::Key, text, None)
    }));
    lines.extend(file.aside.map(|aside| {
        let text = match aside {
            Aside::OneSide => "your voice was only on one side of the file. it is in the middle now",
            Aside::Leaning => "your voice was louder on one side of the file. it is in the middle now",
        };
        say(About::Place, text, None)
    }));
    let ms = |samples: isize| 1000 * samples / SR as isize;
    if file.moved != 0 {
        let by = signed(ms(file.moved) as f64, 0);
        let text = format!("your vocal didn't start with the song. it is moved by {by} ms");
        lines.push(say(About::Place, text, None));
    } else if ms(file.off).abs() >= LATE_MS {
        let text = format!(
            "you sing about {} ms {} the original all through. that stays",
            ms(file.off).abs(),
            if file.off < 0 { "after" } else { "before" }
        );
        lines.push(say(About::Place, text, None));
    }
    lines.extend(file.cut_off.map(|end| {
        if end + HOP >= length {
            let text = "your last note goes on after the music is over. it fades out there";
            return say(About::Place, text, None);
        }
        let at = clock(end as f64 / SR as f64);
        let text = format!("your file stops in the middle of a note at {at}. it fades out there");
        say(About::Lost, text, Some(&format!("go {at}")))
    }));
    lines
}

/// Where it was too loud for its file.
fn clipped(file: &Found, length: usize) -> Option<Line> {
    let first = file.clipped.first()?;
    let places = if file.clipped.len() == 1 {
        "once".into()
    } else {
        format!("in {} places, first", file.clipped.len())
    };
    let text = format!("your file is clipped {places} at {}. that can still be heard", clock(*first));
    // The words go by the file, and the button by the song. What is before the song or after it can't be heard.
    let mut in_song = file.clipped.iter().map(|at| at + file.moved as f64 / SR as f64);
    let there = in_song.find(|at| (0.0..length as f64 / SR as f64).contains(at));
    Some(say(About::Lost, text, there.map(|at| format!("go {}", clock(at))).as_deref()))
}

fn flat(file: &Found) -> Option<Line> {
    let text = "your voice is flat at the top of its file. it was clipped before the file was made, or pressed by a limiter, and that can still be heard";
    file.flat.then(|| say(About::Lost, text, Some("vocal")))
}

/// Why the reverb is a guess.
fn guessed(guess: Guess, rig: &Rig, chain: &Chain) -> Line {
    let text = match guess {
        Guess::Files => {
            let found = unheard(&rig.reference).map_or_else(String::new, |found| found.full() + " ");
            let by_part = |unit: Unit| {
                let blocks = chain.sends.iter().filter(|b| b.does.unit() == unit);
                blocks.flat_map(|b| &b.own).any(|own| !own.auto.is_empty())
            };
            let reverb = if by_part(Unit::Room) {
                "meek tells how much reverb a part has by how wide the voice is there. how long it is stays a guess"
            } else {
                "your voice gets an ordinary reverb"
            };
            let echo = if by_part(Unit::Delay) { "" } else { ", and it may miss an echo" };
            // Only other files would help, so there is nothing to open.
            let text = format!("{found}{reverb}{echo}");
            return say(About::Guess, text, None);
        }
        Guess::Rests(n) => {
            let times = match n {
                0 => "never rests".into(),
                1 => "rests only once".into(),
                n => format!("rests only {n} times"),
            };
            format!(
                "the original {times} for long enough to hear its reverb well, so yours may be a little off, and an echo may be missing"
            )
        }
        Guess::Drowned => "the original's reverb is hardly louder than what is left of its music, so how long it is is a guess".into(),
        Guess::Misread => "something else sounds in the original's rests, such as a breath, so how long its reverb is is a guess".into(),
    };
    say(About::Guess, text, Some("verb"))
}

/// What no setting puts right. `report` is of the take without any, and the song is `length` samples long. `hushed` is whether something
/// was turned off in its rests.
fn cant_save(report: &Report, file: &Found, length: usize, hushed: bool) -> Vec<Line> {
    let mut lines = Vec::new();
    // Lines with hardly a breath between them are one gap for whoever reads this.
    let mut gaps: Vec<[f64; 2]> = Vec::new();
    for &[a, b] in &report.missing {
        match gaps.last_mut() {
            Some(gap) if a - gap[1] < 3.0 => gap[1] = b,
            _ => gaps.push([a, b]),
        }
    }
    if let Some([first, _]) = gaps.first() {
        let some: Vec<String> = gaps
            .iter()
            .take(4)
            .map(|[a, b]| format!("{} to {}", clock(*a), clock(*b)))
            .collect();
        let more = if gaps.len() > 4 { ", and more" } else { "" };
        let text = format!("the original sings here and you don't: {}{more}", some.join(", "));
        lines.push(say(About::Lost, text, Some(&format!("go {}", clock(*first)))));
    }
    lines.extend(clipped(file, length));
    lines.extend(file.noise.and_then(|noise| {
        let under = num(noise, 0);
        // How loud the music is by itself, nobody has measured: a fan may be most of it.
        let music = if file.leaks {
            ", with music from your headphones in it"
        } else {
            ""
        };
        let rests = if hushed { "is off in the longer rests, and " } else { "" };
        let text = format!("there is noise {under} dB under your voice{music}. it {rests}stays under your words");
        (noise < NOISY).then(|| say(About::Dirt, text, Some("vocal")))
    }));
    let echoey = |r: &&Row| r.key == "tail_early" && r.status == Status::Fix && r.diff > 0.0;
    if let Some(room) = report.space.iter().find(echoey) {
        let text = format!(
            "just after the lines you are {} dB louder than the original's reverb. that is the room you sang in, or notes you hold longer, and it stays",
            num(room.diff, 0)
        );
        lines.push(say(About::Dirt, text, Some("vocal")));
    }
    lines
}

/// An EQ that meek has set and that goes a long way.
fn too_far(chain: &Chain) -> Option<Line> {
    let bands = chain.blocks().filter(|b| b.is_open()).filter_map(|b| match &b.does {
        Does::Eq { bands } => Some(bands),
        _ => None,
    });
    let most = bands.flatten().max_by(|a, b| a.gain.abs().total_cmp(&b.gain.abs()));
    let band = most.filter(|b| b.gain.abs() > FAR)?;
    let text = format!(
        "the eq goes {} dB at {} kHz to sound like the original. some of that is the other singer's own voice, and may not suit yours",
        signed(band.gain, 1),
        num(band.freq / 1000.0, 2)
    );
    Some(say(About::Tone, text, Some("eq")))
}

/// What to call a part in a sentence. One that nobody has given a name has a letter, and where it begins says more.
fn called(part: &str, song: &Profile) -> String {
    let start = song.sections.iter().find(|s| s.2 == part).map_or(0.0, |s| s.0);
    let name = part.to_lowercase();
    match part.as_bytes() {
        [b'A'..=b'Z'] => format!("part {part} ({})", clock(start)),
        _ if part.chars().any(|c| c.is_ascii_digit()) || name.starts_with("the ") => name,
        _ => format!("the {name}"),
    }
}

/// What the reverb or the echo of a part is beside that of another one.
#[derive(Clone, Copy, PartialEq)]
enum Beside {
    More,
    Less,
    /// Only this part has one.
    Alone,
    /// Only the other one has.
    Without,
}

impl Beside {
    /// None if they are nearly as loud. `differs_as` doesn't ask the original about those either.
    fn of(there: &Block, other: &Block) -> Option<Beside> {
        match (there.works(), other.works()) {
            (false, false) => return None,
            (true, false) => return Some(Beside::Alone),
            (false, true) => return Some(Beside::Without),
            _ => {}
        }
        let amount = |b: &Block| b.does.knobs().get(b.does.main())?.as_f64();
        let more = amount(there)? - amount(other)?;
        (more.abs() >= CLEAR).then_some(if more > 0.0 { Beside::More } else { Beside::Less })
    }

    fn sign(self) -> f64 {
        if matches!(self, Beside::More | Beside::Alone) { 1.0 } else { -1.0 }
    }

    /// `others` are the parts that these are held against, or none for all that are left.
    fn text(self, unit: Unit, parts: &[String], others: &[String]) -> String {
        let (kind, one) = if unit == Unit::Room {
            ("reverb", "a reverb")
        } else {
            ("echo", "an echo")
        };
        let has = |many: bool| if many { "have" } else { "has" };
        let (names, have) = (listed(parts), has(parts.len() > 1));
        let rest = match others.len() {
            0 => "the rest".into(),
            1..=3 => listed(others),
            many => format!("{many} other parts"),
        };
        let many = others.len() > 1;
        match self {
            Beside::More => format!("{names} {have} more {kind} than {rest}. yours does too"),
            Beside::Less => format!("{names} {have} less {kind} than {rest}. yours does too"),
            Beside::Alone => format!("{names} {have} {one}, and {rest} {} none. yours does too", has(many)),
            Beside::Without => {
                let does = if many { "do" } else { "does" };
                format!("{names} {have} no {kind}, and {rest} {does}. yours has none there either")
            }
        }
    }
}

/// One line for all the parts that a match gave the same kind of difference. It only says what the original by itself shows too, and
/// names the parts that it is about, unless it is all of them.
fn own_in_parts(rig: &Rig, chain: &Chain) -> Vec<Line> {
    let song = &rig.reference;
    let parts: Vec<&str> = rig.parts().into_iter().flatten().collect();
    let mut lines = Vec::new();
    for block in &chain.sends {
        let unit = block.does.unit();
        let set: Vec<Block> = parts
            .iter()
            .filter_map(|part| chain.within(Some(part)).block(block.id).cloned())
            .collect();
        let is_meeks = |part: &str| {
            block
                .own_in(part)
                .is_some_and(|own| own.auto.iter().any(|knob| knob == block.does.main()))
        };
        let mut told: Vec<(Beside, Vec<usize>, Vec<usize>)> = Vec::new();
        for (p, part) in parts.iter().enumerate().filter(|(_, part)| is_meeks(part)) {
            let beside = |is: Beside| {
                let others = (0..parts.len()).filter(|q| *q != p && Beside::of(&set[p], &set[*q]) == Some(is));
                let others: Vec<usize> = others.filter(|q| rig.has_more(unit, is.sign(), [part, parts[*q]])).collect();
                (is, others)
            };
            // One line is enough for a part.
            let all = [Beside::Without, Beside::Less, Beside::More, Beside::Alone].map(beside);
            let Some((is, others)) = all.into_iter().max_by_key(|(_, others)| others.len()) else {
                continue;
            };
            if others.is_empty() {
                continue;
            }
            match told.iter_mut().find(|(said, _, beside)| *said == is && *beside == others) {
                Some((_, those, _)) => those.push(p),
                None => told.push((is, vec![p], others)),
            }
        }
        // What one line says of two parts, the other way round, is no second line.
        for i in (0..told.len()).rev() {
            let (_, those, others) = &told[i];
            let is_said = |p: &usize, q: &usize| told.iter().enumerate().any(|(j, x)| j != i && x.1.contains(q) && x.2.contains(p));
            if those.iter().all(|p| others.iter().all(|q| is_said(p, q))) {
                told.remove(i);
            }
        }
        lines.extend(told.into_iter().map(|(is, those, others)| {
            let names = |all: &[usize]| -> Vec<String> { all.iter().map(|p| called(parts[*p], song)).collect() };
            let is_all = those.len() + others.len() == parts.len();
            let text = is.text(unit, &names(&those), &if is_all { Vec::new() } else { names(&others) });
            let first = song.sections.iter().find(|s| those.iter().any(|p| parts[*p] == s.2));
            say(About::Fine, text, first.map(|s| format!("go {}", clock(s.0))).as_deref())
        }));
    }
    lines
}

/// These with an "and" before the last.
fn listed<X: AsRef<str>>(all: &[X]) -> String {
    let all: Vec<&str> = all.iter().map(AsRef::as_ref).collect();
    match all.split_last() {
        Some((last, [])) => (*last).into(),
        Some((last, others)) => format!("{} and {last}", others.join(", ")),
        None => String::new(),
    }
}

/// A page plays the blocks by themselves and all through the song in one way, so it lacks what is done to the whole song, and what a
/// part has of its own.
fn only_in_the_file(rig: &Rig, chain: &Chain, music: &[f32], words: &Words, hushed: bool, fades: bool) -> String {
    let mut lacks = vec!["the limiter"];
    let song = chain.within(None);
    let differs = |part: &str| {
        let there = chain.within(Some(part));
        let mut blocks = there.blocks().zip(song.blocks());
        blocks.any(|(there, song)| there != song && (there.works() || song.works()))
    };
    if rig.reference.sections.iter().any(|s| differs(&s.2)) {
        lacks.push("what a part has of its own");
    }
    if words.gain.iter().any(|by| by.abs() >= f64::from(SAME)) {
        lacks.push("your words evened out");
    }
    if hushed {
        lacks.push("the silence between your lines");
    }
    if music.iter().any(|by| by.abs() >= SAME) {
        lacks.push("the off-vocal as loud as in the original");
    }
    if fades {
        lacks.push("the fade at the end");
    }
    format!("turn a knob and you hear it without {}, until you finish again", listed(&lacks))
}

/// A reading in the words of the page.
fn word(key: &str) -> &str {
    match key {
        "spread" => "swing",
        "micro" => "evenness",
        "presence_p10" => "presence",
        "sib_peak" => "esses",
        "tail_early" => "reverb",
        "tail_rt60" => "reverb decay",
        "tail_highs" => "reverb highs",
        "tail_lows" => "reverb lows",
        "tail_width" => "reverb width",
        other => other,
    }
}

/// What is still not as in the original once the chain is set, for a `take` of the voice through it. A reverb that is a guess has
/// nothing to be held against. Where a part has a reverb or an echo of its own, it and the rest are read by themselves: together they
/// would be neither.
fn still_off(rig: &Rig, chain: &Chain, take: &Take, is_guess: bool) -> Result<Vec<String>, String> {
    let report = rig.judge(chain, take, &rig.measure(take)?)?;
    let louder = rig.louder(&take.track);
    let known = |key: &str| !is_guess || !(key.starts_with("tail") || key == "delay");
    let by = |key: &str, diff: f64| {
        let unit = if key == "tail_rt60" { "s" } else { "dB" };
        let digits = if key == "tail_rt60" { 2 } else { 1 };
        format!("{} {} {unit}", word(key), signed(diff, digits))
    };
    let own = |part: Option<&str>| part.is_some_and(|part| chain.sends.iter().any(|b| b.own.iter().any(|own| own.part == part)));
    let parts: Vec<Option<&str>> = rig.parts().into_iter().filter(|part| own(*part)).collect();
    let mut rest = vec![false; rig.count_of_lines()];
    for part in rig.parts().into_iter().filter(|part| !own(*part)) {
        rest.iter_mut().zip(rig.lines_in(part)).for_each(|(all, line)| *all |= line);
    }
    let mut lines = Vec::new();
    if louder.abs() >= OFF {
        lines.push(format!("level {} dB at a usual moment", signed(louder, 1)));
    }
    let fix = |rows: &[Row]| -> Vec<String> {
        let rows = rows.iter().filter(|r| r.status == Status::Fix && known(r.key));
        rows.map(|r| by(r.key, r.diff)).collect()
    };
    let space = |lines: &[bool]| -> Result<Vec<String>, String> {
        let there = rig.over(lines);
        Ok(fix(&there.compare(&there.read(take)?).space))
    };
    lines.extend(fix(&report.dynamics));
    if parts.is_empty() || !rest.contains(&true) {
        lines.extend(fix(&report.space));
    } else {
        lines.extend(space(&rest)?);
    }
    if report.delay.status == Status::Fix && known("delay") {
        lines.push("delay".into());
    }
    if report.tone.fit.as_ref().is_some_and(|fit| !fit.bands.is_empty()) {
        lines.push("tone".into());
    }
    let sections = report.sections.iter().filter(|s| s.status == Status::Fix);
    lines.extend(sections.map(|s| format!("{} at {}: level {} dB", s.name, clock(s.start), signed(s.diff, 1))));
    for part in parts.iter().copied().flatten() {
        let all = space(&rig.lines_in(Some(part)))?;
        lines.extend(all.into_iter().map(|what| format!("only in {part}: {what}")));
    }
    let is_read = |odd: &&Odd| report.space.iter().any(|row| row.key == odd.key) && parts.contains(&Some(odd.part.as_str()));
    let odd = report.odd.iter().filter(|odd| known(odd.key) && !is_read(odd));
    lines.extend(odd.map(|odd| {
        // A tone and a delay have more to them than one number.
        let what = if matches!(odd.key, "tone" | "delay") {
            odd.key.into()
        } else {
            by(odd.key, odd.diff)
        };
        format!("only in {}: {what}", odd.part)
    }));
    Ok(lines)
}
