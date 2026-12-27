//! A finished song: the match, the sound of it, the last step, and what whoever sang it should know. It asks for no file, so the
//! command, the server and the page can all have the same song from it.

use serde::{Deserialize, Serialize};

use crate::careful::Guess;
use crate::chain::{Chain, Does, Fader};
use crate::compare::{Report, Row, Status};
use crate::dsp::{Audio, HOP, SR};
use crate::fmt::{clock, num, signed};
use crate::mixer::Rig;
use crate::music::{MOST, Music};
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
    /// Whether an EQ of meek's leaves some of the tone on purpose. That is in none of them either.
    pub leaves_tone: bool,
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
    let mut all = about(file, inst.len());
    all.extend(cant_save(&rig.whole(&Chain::usual())?, file, inst.len(), hushed));
    all.extend(words.told.map(|at| {
        let at = clock(at);
        let text = format!("some words were much louder or quieter than their line. they are evened out, most at {at}");
        say(About::Place, text, Some(&format!("go {at}")))
    }));
    all.extend(flat(file));
    all.extend(guess.map(|guess| guessed(guess, rig, &chain)));
    all.extend(may_echo(rig, &chain));
    // What is said at the end is of the song as it is, with its words evened out.
    let after = rig.judge(&chain, &take, &rig.measure(&take)?)?;
    // Where meek was to set no EQ, nobody asked what one would leave.
    let fit = after.tone.fit.as_ref().filter(|_| !chain.open(Unit::Eq).is_empty());
    let tone = fit.and_then(|fit| fit.says.as_ref());
    all.extend(tone.map(|says| say(About::Tone, format!("your tone: {says}"), Some("eq"))));
    let leaves_tone = fit.is_some_and(|fit| fit.left.is_some());
    if music.is_guess {
        let text = "the off-vocal hardly fits the original, so its level is a guess";
        all.push(say(About::Guess, text, None));
    }
    if let Some(moves) = music.moves.as_ref().filter(|moves| moves.dip < 0.0) {
        let by = num(-moves.dip, 0);
        let text = if moves.dip <= -MOST {
            format!("the original turns its music down by more than {by} dB while they sing. yours goes down by {by}")
        } else {
            format!("the original turns its music down by {by} dB while they sing. yours does too")
        };
        all.push(say(About::Fine, text, None));
    }
    let lines = rig.lines();
    let fade = music.fade(&rig.original, &take.track.k, &lines);
    if !fade.is_empty() {
        all.push(say(About::Fine, "the original fades out at the end. yours does too", None));
    }
    for (gain, by) in gain.chunks_mut(HOP / MS).zip(&fade) {
        gain.iter_mut().for_each(|gain| *gain *= amp(*by) as f32);
    }

    let voice = Voice {
        vocal,
        chain: &chain,
        gain: &gain,
    };
    let mut sings = gain.clone();
    if file.leaks {
        // Music from headphones is no voice. It would hold the song's own down in the rests.
        rig.only_sung(&mut sings);
    }
    let sung: Vec<[usize; 3]> = lines.into_iter().filter(|(_, sung)| *sung).map(|(line, _)| line).collect();
    let voice = sound(&[voice], inst.len());
    let mut level = music.under(vocal, &sings, &sung);
    let spare = music.moves.as_ref().filter(|moves| moves.dip < 0.0).map(|_| voice.clone());
    let mut done = crate::last::finish(voice, inst, &level, goal);
    if let (Some(voice), Some(less)) = (spare, music.pressed(vocal, &sings, &sung, &done.gain)) {
        level = less.under(vocal, &sings, &sung);
        done = crate::last::finish(voice, inst, &level, goal);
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
        live: only_in_the_file(&music, &words, hushed, !fade.is_empty()),
        off: still_off(&after, rig.louder(&take.track), guess.is_some()),
        is_guess: guess.is_some(),
        leaves_tone,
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

/// Why the reverb is a guess, which one your voice got, and what to do if it is a wrong one.
fn guessed(guess: Guess, rig: &Rig, chain: &Chain) -> Line {
    let original = &rig.reference;
    let set = chain.sends.iter().filter(|b| b.works()).find_map(|b| match &b.does {
        Does::Verb(room) => Some(num(room.decay, 1)),
        _ => None,
    });
    let yours = set
        .as_ref()
        .map_or("yours gets none".into(), |long| format!("yours gets one of {long} s"));
    // Nobody has listened for an echo between the words, or nobody can tell. `may_echo` says that one by itself.
    let echo = if original.heard().is_none() {
        ", and an echo may be missing"
    } else {
        ""
    };
    let why = match guess {
        // Only other files would help, so there is nothing to open.
        Guess::Files => {
            let found = unheard(original).map_or_else(String::new, |found| found.full() + " ");
            return say(About::Guess, format!("{found}so your reverb is a guess: {yours}{echo}"), None);
        }
        Guess::Rests(n) => {
            let times = match n {
                0 => "never rests".into(),
                1 => "rests only once".into(),
                n => format!("rests only {n} times"),
            };
            format!("the original {times} for long enough to hear its reverb well")
        }
        Guess::Drowned => "the original's reverb is hardly louder than what is left of its music".into(),
        Guess::Misread => "something else sounds in the original's rests, such as a breath".into(),
        Guess::Echo => "the original's echo hides its reverb".into(),
        Guess::Length => "the original's reverb sounds longer in some places than in others".into(),
    };
    let then = if set.is_some() {
        "if your lines ring on longer than the original's, turn the reverb down. if they are drier, turn it up"
    } else {
        "if the original's lines ring on and yours don't, turn the reverb up"
    };
    say(
        About::Guess,
        format!("{why}, so your reverb is a guess: {yours}{echo}. {then}"),
        Some("verb"),
    )
}

/// An echo that the original may have, and that yours was not given.
fn may_echo(rig: &Rig, chain: &Chain) -> Option<Line> {
    let time = rig.reference.may_repeat()?;
    let has = chain.sends.iter().any(|b| b.works() && matches!(b.does, Does::Echo(_)));
    let ms = num(1000.0 * time, 0);
    let text =
        format!("the original may have an echo every {ms} ms, too soft to be sure. yours has none. if you hear one there, turn yours up");
    (!has).then(|| say(About::Guess, text, Some("echo")))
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

/// A page plays the blocks by themselves, so it lacks what is done to the whole song.
fn only_in_the_file(music: &[f32], words: &Words, hushed: bool, fades: bool) -> String {
    let mut lacks = vec!["the limiter"];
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
    let last = lacks.pop().unwrap_or_default();
    let all = if lacks.is_empty() {
        last.into()
    } else {
        format!("{} and {last}", lacks.join(", "))
    };
    format!("turn a knob and you hear it without {all}, until you finish again")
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

/// What is still not as in the original once the chain is set. A reverb that is a guess has nothing to be held against.
fn still_off(report: &Report, louder: f64, is_guess: bool) -> Vec<String> {
    let known = |key: &str| !is_guess || !(key.starts_with("tail") || key == "delay");
    let by = |key: &str, diff: f64| {
        let unit = if key == "tail_rt60" { "s" } else { "dB" };
        let digits = if key == "tail_rt60" { 2 } else { 1 };
        format!("{} {} {unit}", word(key), signed(diff, digits))
    };
    let mut lines = Vec::new();
    if louder.abs() >= OFF {
        lines.push(format!("level {} dB at a usual moment", signed(louder, 1)));
    }
    let rows = report.dynamics.iter().chain(&report.space).filter(|r| r.status == Status::Fix);
    lines.extend(rows.filter(|r| known(r.key)).map(|r| by(r.key, r.diff)));
    if report.delay.status == Status::Fix && known("delay") {
        lines.push("delay".into());
    }
    if report.tone.fit.as_ref().is_some_and(|fit| !fit.bands.is_empty()) {
        lines.push("tone".into());
    }
    let parts = report.sections.iter().filter(|s| s.status == Status::Fix);
    lines.extend(parts.map(|s| format!("{} at {}: level {} dB", s.name, clock(s.start), signed(s.diff, 1))));
    lines.extend(report.odd.iter().filter(|odd| known(odd.key)).map(|odd| {
        // A tone and a delay have more to them than one number.
        let what = if matches!(odd.key, "tone" | "delay") {
            odd.key.into()
        } else {
            by(odd.key, odd.diff)
        };
        format!("only in {}: {what}", odd.part)
    }));
    lines
}
