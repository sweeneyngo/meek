//! How loud the off-vocal is inside the original. Its own file is often louder or quieter, and many songs turn their music down while
//! somebody sings.

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, FPS, HOP, SR};
use crate::sound::{MS, amp};
use crate::stats::{db, mean, median, percentile, runs};

/// How long the stretches are over which the off-vocal is looked for in the song, in samples, and how many make a second.
const STRETCH: usize = SR / 10;
const SECOND: usize = 10;
/// A voice this far under its loud moments isn't singing, in dB.
const UNSUNG: f64 = 20.0;
/// A second of the off-vocal this far under its loudest one says nothing about its level, in dB.
const FAINT: f64 = 30.0;
/// In its quiet seconds a song is hardly louder than its music. If the level says that the music is this far under them, in dB, it
/// is wrong, or the music goes down a long way for the voice. Then the song has to be as much like its off-vocal there, from 0 to 1,
/// as only the same music is: 0.96 and more in 54 songs, and 0.84 at most with the music of another.
const HIDDEN: f64 = 6.0;
const FITS: f64 = 0.9;

/// A song whose original keeps more of its music than this in the voice, in dB, has another mix as its off-vocal. Then nobody can
/// tell how the level moves.
const ANOTHER_MIX: f64 = -20.0;
/// Nobody sings where the voice is this far under its loud moments, in dB, from so many stretches before until so many after. Many
/// songs let their music come back slowly, and the end of that is no rest.
const STILL: f64 = 24.0;
const BEFORE: usize = 10;
const AFTER: usize = 3;
/// A stretch of the off-vocal this far under its loudest one says nothing about how the level moves, in dB.
const SILENT: f64 = 40.0;
/// It takes this many stretches with a voice, and as many without, to tell how the level moves.
const ENOUGH: usize = 50;
/// A level is read over this many stretches to each side, the near ones and the loud ones counting more.
const NEAR: usize = 30;
/// A level in the rests that moves by less than this over the song, in dB, stays the same.
const FADES: f64 = 2.0;
/// Under a voice it also seems to move, by 3 dB in very loud songs. From here on, in dB under the usual, it does.
const SINKS: f64 = 6.0;
/// Under a voice that is this much louder than the music, in dB, nobody can tell how loud the music is.
const DROWNED: f64 = 10.0;
/// The music goes down for the voice if it does so by this much in the original, in dB, and never by more than that. A limiter alone
/// makes about 1 dB of it, and ours does so too.
const LEAST: f64 = 1.5;
pub(crate) const MOST: f64 = 6.0;
/// Somebody may leave the music down for a whole verse by hand. Then it doesn't come up between two lines, if they are this many
/// stretches apart or more: in the second half of that it is still as far down as in so many stretches of singing on each side, but for
/// this share of the way, and nearer to how loud it is in all lines than in all rests. A line begins and ends softly, and there the
/// music of a loud song is hardly down.
const GAP: usize = 6;
const BESIDE: usize = 10;
const UP: f64 = 0.3;
/// How long the music stays down after your voice, and how fast it goes down and comes back, in milliseconds.
const HOLD_MS: usize = 300;
const DOWN_MS: f64 = 40.0;
const UP_MS: f64 = 200.0;
/// Where it is this far down, from 0 to 1, when the original leaves it down between two lines, it stays so. You may end the one so many
/// stretches before the original, or begin the other so many after it.
const STILL_DOWN: f64 = 0.5;
const APART: usize = 10;
/// You may begin a line so many frames before the original, or end it so many after.
const AROUND: usize = 20;
/// A song fades out if its music ends this far under where it usually is, in dB. The fade begins where it leaves that by this much. If
/// somebody sings on there and goes down by less than half of it, only the music goes.
const GONE: f64 = 10.0;
const LEAVES: f64 = 1.0;
/// A limiter that turns the lines down by less than this against the rests, in dB, changes nothing that can be heard.
const PRESSED: f64 = 0.3;

/// What a song's two files tell about its music. It is read once, and kept with the song.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Music {
    /// How much louder the off-vocal is in the original than in its own file, while the original sings, in dB.
    pub sung: f64,
    /// Whether the two hardly fit, so that only how loud they are could be held against each other.
    pub is_guess: bool,
    /// None if it is as loud all through, or if nobody can tell.
    #[serde(default)]
    pub moves: Option<Moves>,
}

/// How the level of the music moves, in dB from how loud its file is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Moves {
    /// While nobody sings, for every tenth of a second. The last one holds until the end.
    pub rests: Vec<f32>,
    /// How much further down it is while somebody does.
    pub dip: f64,
    /// Where it stays down between two lines, from one tenth of a second to another.
    #[serde(default)]
    pub stays: Vec<[usize; 2]>,
    /// The tenth of a second from which on the whole song fades out, its voice too, if it does.
    #[serde(default)]
    pub fades: Option<usize>,
}

impl Moves {
    /// The level while nobody sings, so many tenths of a second into the song. It goes in a straight line from the middle of one to the
    /// middle of the next.
    fn rest(&self, tenths: f64) -> f64 {
        let at = (tenths - 0.5).max(0.0);
        let [from, to] = [at as usize, at as usize + 1].map(|n| self.rests.get(n).or(self.rests.last()).map_or(0.0, |&l| f64::from(l)));
        from + (to - from) * at.fract()
    }
}

/// A tenth of a second: how loud the voice is in dB, the power of the song and of the off-vocal, and what of the off-vocal is in the
/// song.
#[derive(Clone)]
struct Stretch {
    voice: f64,
    song: f64,
    own: f64,
    both: f64,
}

impl Stretch {
    /// How much louder the off-vocal is in the song than in its own file, in dB.
    fn level(&self) -> f64 {
        2.0 * db(self.both / self.own)
    }
}

impl Music {
    /// An off-vocal that is `sung` dB louder in the original than in its file, all through.
    pub fn at(sung: f64) -> Music {
        Music {
            sung,
            is_guess: false,
            moves: None,
        }
    }

    /// `voice` is what is left of `full` without `music`, and all three start together. The voice only says where somebody sings:
    /// where the level moves, some of the music is left in it. `bleed` says how much, in dB.
    pub fn read(full: &Audio, voice: &Audio, music: &Audio, bleed: f64) -> Music {
        let all = stretches(full, voice, music);
        let top = percentile(&all.iter().map(|s| s.voice).collect::<Vec<_>>(), 95.0);
        // Where the off-vocal is silent, nothing says how loud it is.
        let sung = all.iter().filter(|s| s.voice > top - UNSUNG && s.own > 0.0);
        // By the usual moment, because a voice has a little in common with any music, and as often too much as too little.
        let gain = median(&sung.map(|s| s.both / s.own).collect::<Vec<_>>());
        let found = (gain > 0.0).then(|| 2.0 * db(gain));
        let (least, alike) = quiet(&all);
        let sure = found.filter(|sung| *sung >= least - HIDDEN || alike >= FITS);
        Music {
            sung: sure.unwrap_or(if least.is_nan() { 0.0 } else { least }),
            is_guess: sure.is_none(),
            moves: sure.filter(|_| bleed <= ANOTHER_MIX).and_then(|_| moves(&all, top)),
        }
    }

    /// What to turn the off-vocal by at the start of every millisecond, for the voice of `vocal`, which is at its place in the song
    /// and turned by `gain`. `lines` are those of the original that you sing, in frames. The last value holds until the end.
    pub fn under(&self, vocal: &Audio, gain: &[f32], lines: &[[usize; 3]]) -> Vec<f32> {
        let Some(moves) = &self.moves else {
            return vec![amp(self.sung) as f32];
        };
        let down = singing(vocal, gain, lines, &moves.stays).into_iter().enumerate();
        let level = |(j, down): (usize, f64)| moves.rest((j * MS) as f64 / STRETCH as f64) + moves.dip * down;
        down.map(|at| amp(level(at)) as f32).collect()
    }

    /// The same for a song that the limiter turns by `limiter` once the music is at `under`. It goes down in your lines as the original's
    /// did, and that is in what was read from the original. None if it hardly does.
    pub fn pressed(&self, vocal: &Audio, gain: &[f32], lines: &[[usize; 3]], limiter: &[f32]) -> Option<Music> {
        let moves = self.moves.as_ref().filter(|moves| moves.dip < 0.0)?;
        let down = singing(vocal, gain, lines, &moves.stays);
        let usual = |there: fn(f64) -> bool| {
            let some = down.iter().zip(limiter).filter(|(down, _)| there(**down));
            mean(&some.map(|(_, &gain)| 2.0 * db(f64::from(gain))).collect::<Vec<_>>())
        };
        let by = (usual(|down| down > 0.9) - usual(|down| down < 0.1)).clamp(moves.dip, 0.0);
        // Under your voice the music stays as loud as it is, so the rests give way.
        let rests = moves.rests.iter().map(|level| level + by as f32).collect();
        let dip = moves.dip - by;
        (by <= -PRESSED).then(|| Music {
            moves: Some(Moves {
                rests,
                dip,
                ..moves.clone()
            }),
            ..self.clone()
        })
    }

    /// What turns a voice down with a song that fades out, in dB by the frame. Empty if it doesn't. `yours` is how loud your voice is by
    /// the frame, and `lines` are the `original`'s, with whether you sing them.
    pub fn fade(&self, original: &[f32], yours: &[f32], lines: &[([usize; 3], bool)]) -> Vec<f64> {
        let Some((moves, from)) = self.moves.as_ref().and_then(|moves| Some((moves, moves.fades?))) else {
            return Vec::new();
        };
        let before = moves.rest(from as f64 + 0.5);
        let per_frame = SECOND as f64 / FPS;
        let falls = |t: usize| {
            if (t as f64 * per_frame) < from as f64 {
                0.0
            } else {
                (moves.rest(t as f64 * per_frame) - before).min(0.0)
            }
        };
        // A match has already turned a line down that is quieter in the original, but all of it by one number. It gets that back, and
        // then goes down with the music.
        let power = |k: &[f32], a: usize, b: usize, by: &dyn Fn(usize) -> f64| {
            let some = k[a.min(k.len())..b.min(k.len())].iter().zip(a..);
            db(some.map(|(&x, t)| f64::from(x) * 10f64.powf(by(t) / 10.0)).sum::<f64>())
        };
        let off = |a, b| power(original, a, b, &|_| 0.0) - power(yours, a, b, &falls);
        let (fading, whole): (Vec<[usize; 3]>, Vec<[usize; 3]>) = lines
            .iter()
            .filter(|(_, sung)| *sung)
            .map(|(line, _)| *line)
            .partition(|line| falls(line[2]) < 0.0);
        let usual = whole.iter().map(|&[a, _, b]| off(a, b)).collect::<Vec<_>>();
        let usual = if usual.is_empty() { 0.0 } else { median(&usual) };
        let mut back: Vec<(usize, f64)> = whole.last().map(|line| (line[2], 0.0)).into_iter().collect();
        for [a, _, b] in fading {
            let took = power(yours, a, b, &|_| 0.0) - power(yours, a, b, &falls);
            let by = (off(a, b) - usual).clamp(0.0, took.max(0.0));
            back.extend([(a, by), (b, by)]);
        }
        (0..yours.len()).map(|t| falls(t) + between(&back, t)).collect()
    }
}

/// How the level moves with the voice, whose loud moments are at `top`.
fn moves(all: &[Stretch], top: f64) -> Option<Moves> {
    let least = all.iter().map(|s| s.own).fold(0.0, f64::max) * 10f64.powf(-SILENT / 10.0);
    let heard = |n: &usize| all[*n].own > least && all[*n].both > 0.0;
    let near = |n: usize| &all[n.saturating_sub(BEFORE)..(n + AFTER + 1).min(all.len())];
    let (sung, mut rests): (Vec<usize>, Vec<usize>) = (
        (0..all.len()).filter(heard).filter(|&n| all[n].voice > top - UNSUNG).collect(),
        (0..all.len())
            .filter(heard)
            .filter(|&n| near(n).iter().all(|s| s.voice <= top - STILL))
            .collect(),
    );
    let stays = left_down(all, top, &sung, &rests);
    rests.retain(|n| !stays.iter().any(|[a, b]| (a..b).contains(&n)));
    if sung.len() < ENOUGH || rests.len() < ENOUGH {
        return None;
    }
    let mut level = slowly(all, &rests);
    let there: Vec<f64> = rests.iter().map(|&n| level[n]).collect();
    let mut moves = percentile(&there, 95.0) - percentile(&there, 5.0) >= FADES;
    // Far from a rest nobody knows how loud the music would be in one, if that isn't the same all through.
    let by_rest = |n: usize, far: usize| rests.get(rests.partition_point(|m| m + far < n)).is_some_and(|&m| m <= n + far);
    let mut known: Vec<usize> = sung.iter().copied().filter(|&n| by_rest(n, NEAR)).collect();
    if !moves {
        level = vec![median(&there); all.len()];
        known.clone_from(&sung);
    }
    let read = median(&known.iter().map(|&n| all[n].level() - level[n]).collect::<Vec<_>>());
    // Under the voice the music is as loud as it was read there, so what is too much of a dip is missing in the rests.
    let dip = if read <= -LEAST { read.max(-MOST) } else { 0.0 };
    let missing = if dip < 0.0 { read - dip } else { 0.0 };
    // A long line has no rest in it, and the music may go away under half of it. So away from the rests the lines tell where it goes,
    // without the dip.
    let usual = median(&sung.iter().map(|&n| all[n].level()).collect::<Vec<_>>());
    let clear = |n: usize| db(all[n].own / STRETCH as f64) + usual >= all[n].voice - DROWNED;
    let away = |n: &usize| !by_rest(*n, NEAR / 2) && clear(*n);
    let mut both: Vec<usize> = sung.iter().copied().filter(away).chain(rests.iter().copied()).collect();
    let mut as_rests = all.to_vec();
    if dip < 0.0 {
        sung.iter().for_each(|&n| as_rests[n].both *= amp(-read));
    }
    both.sort_unstable();
    let through = slowly(&as_rests, &both);
    let there: Vec<f64> = both.iter().map(|&n| through[n]).collect();
    moves |= percentile(&there, 0.0) <= median(&there) - SINKS;
    if moves {
        level = through;
    } else if dip < 0.0 {
        level.truncate(1);
    } else {
        return None;
    }
    let fades = fades_out(all, top, &level);
    // A song is kept as text, and nobody hears a hundredth.
    let rests = level
        .iter()
        .map(|level| ((100.0 * (level + missing)).round() / 100.0) as f32)
        .collect();
    let stays = if dip < 0.0 { stays } else { Vec::new() };
    Some(Moves { rests, dip, stays, fades })
}

/// The stretch from which on the whole song fades out, if it does. `level` is the music's while nobody sings, and the voice's loud
/// moments are at `top`.
fn fades_out(all: &[Stretch], top: f64, level: &[f64]) -> Option<usize> {
    let usual = median(level);
    let from = level.iter().rposition(|&l| l >= usual - LEAVES)?;
    let there = (from..level.len()).map(|n| (level[n] - usual, all[n].voice - top));
    let over = there.filter(|(fall, _)| *fall <= -GONE).map(|(fall, voice)| voice - fall / 2.0);
    let sings_on = percentile(&over.collect::<Vec<_>>(), 95.0) > 0.0;
    (level.last()? <= &(usual - GONE) && !sings_on).then_some(from)
}

/// The level over all of these, in dB.
fn together<'a>(some: impl Iterator<Item = &'a Stretch>) -> f64 {
    let [both, own] = some.fold([0.0; 2], |[both, own], s| [both + s.both, own + s.own]);
    2.0 * db(both / own)
}

/// Where the music stays down between two lines, from one stretch to another.
fn left_down(all: &[Stretch], top: f64, sung: &[usize], rests: &[usize]) -> Vec<[usize; 2]> {
    let usual = |some: &[usize]| median(&some.iter().map(|&n| all[n].level()).collect::<Vec<_>>());
    let (low, high) = (usual(sung), usual(rests));
    let dip = low - high;
    if dip.is_nan() || dip > -LEAST {
        return Vec::new();
    }
    let sings = |s: &Stretch| s.voice > top - UNSUNG;
    let quiet: Vec<bool> = all.iter().map(|s| !sings(s)).collect();
    let gaps = runs(&quiet).into_iter().filter(|&(a, b)| a > 0 && b < all.len() && b - a >= GAP);
    let stay = gaps.filter(|&(a, b)| {
        let beside = all[a.saturating_sub(BESIDE)..a].iter().chain(&all[b..(b + BESIDE).min(all.len())]);
        let there = together(all[usize::midpoint(a, b)..b].iter());
        there - together(beside.filter(|s| sings(s))) < -dip * UP && there < f64::midpoint(low, high)
    });
    stay.map(|(a, b)| [a, b]).collect()
}

/// The level in dB for each stretch, read from those in `some`, which are in order. Where none of them is near, it goes in a straight
/// line from the last level to the next.
fn slowly(all: &[Stretch], some: &[usize]) -> Vec<f64> {
    let weight = |far: usize| 0.5 + 0.5 * (std::f64::consts::PI * far as f64 / (NEAR + 1) as f64).cos();
    let read = |&n: &usize| {
        let near = &some[some.partition_point(|&m| m + NEAR < n)..some.partition_point(|&m| m <= n + NEAR)];
        let sum = |of: fn(&Stretch) -> f64| near.iter().map(|&m| weight(m.abs_diff(n)) * of(&all[m])).sum::<f64>();
        (n, 2.0 * db(sum(|s| s.both) / sum(|s| s.own)))
    };
    let known: Vec<(usize, f64)> = some.iter().map(read).collect();
    (0..all.len()).map(|n| between(&known, n)).collect()
}

/// What is at `n` if it goes in a straight line from each of the `known` to the next. 0 if nothing is known.
fn between(known: &[(usize, f64)], n: usize) -> f64 {
    let after = known.partition_point(|&(m, _)| m <= n);
    match (after.checked_sub(1).map(|k| known[k]), known.get(after)) {
        (Some((a, from)), Some(&(b, to))) => from + (to - from) * (n - a) as f64 / (b - a) as f64,
        (Some((_, level)), None) | (None, Some(&(_, level))) => level,
        (None, None) => 0.0,
    }
}

/// How far the music is down for a voice at the start of every millisecond, from 0 to 1. The take is heard before its compressor,
/// which lifts the noise between the lines, and where `gain` turns it off it is no voice. In one of your `lines` it only has to be
/// about as loud as that line: many verses are sung far softer than their chorus.
fn singing(vocal: &Audio, gain: &[f32], lines: &[[usize; 3]], stays: &[[usize; 2]]) -> Vec<f64> {
    let [left, right] = &vocal.0;
    let power = |(l, r): (&[f32], &[f32])| db(l.iter().chain(r).map(|v| f64::from(v * v)).sum::<f64>() / HOP as f64);
    let frames: Vec<f64> = left.par_chunks(HOP).zip(right.par_chunks(HOP)).map(power).collect();
    let mut least = vec![percentile(&frames, 95.0) - UNSUNG; frames.len()];
    for [a, b, _] in lines {
        let line = a.saturating_sub(AROUND).min(frames.len())..(b + AROUND).min(frames.len());
        let own = percentile(&frames[line.clone()], 95.0) - UNSUNG;
        least[line].iter_mut().for_each(|least| *least = least.min(own));
    }
    let mut stay = vec![false; (vocal.len() / STRETCH + 1).max(stays.last().map_or(0, |[_, b]| b + APART))];
    stays.iter().for_each(|&[a, b]| stay[a.saturating_sub(APART)..b + APART].fill(true));
    let [falls, comes] = [DOWN_MS, UP_MS].map(|ms| 1.0 - (-1.0 / ms).exp());
    let (mut down, mut held) = (0.0, 0);
    let step = |j: usize| {
        let t = j * MS / HOP;
        let sings = t < frames.len() && frames[t] > least[t] && gain.get(j).is_none_or(|&g| g > 0.0);
        held = if sings {
            HOLD_MS
        } else if stay[j * MS / STRETCH] && down > STILL_DOWN {
            1
        } else {
            held.saturating_sub(1)
        };
        down += if held > 0 { (1.0 - down) * falls } else { -down * comes };
        down
    };
    (0..=vocal.len() / MS).map(step).collect()
}

fn stretches(full: &Audio, voice: &Audio, music: &Audio) -> Vec<Stretch> {
    let length = full.len().min(voice.len()).min(music.len());
    let stretch = |n: usize| {
        let (mut voiced, mut song, mut own, mut both) = (0.0, 0.0, 0.0, 0.0);
        for ((f, v), m) in full.0.iter().zip(&voice.0).zip(&music.0) {
            for s in n * STRETCH..(n + 1) * STRETCH {
                let [f, v, m] = [f[s], v[s], m[s]].map(f64::from);
                voiced += v * v;
                song += f * f;
                own += m * m;
                both += f * m;
            }
        }
        Stretch {
            voice: db(voiced / STRETCH as f64),
            song,
            own,
            both,
        }
    };
    (0..length / STRETCH).into_par_iter().map(stretch).collect()
}

/// The seconds where a song is the least but its off-vocal: how much louder it is there, in dB, and how much alike the two are, from 0
/// to 1. NaN without a sound of the off-vocal.
fn quiet(all: &[Stretch]) -> (f64, f64) {
    let sum = |second: &[Stretch], of: fn(&Stretch) -> f64| second.iter().map(of).sum::<f64>();
    let second = |s: &[Stretch]| [sum(s, |s| s.song), sum(s, |s| s.own), sum(s, |s| s.both)];
    let mut seconds: Vec<[f64; 3]> = all.chunks(SECOND).map(second).collect();
    let least = seconds.iter().map(|s| s[1]).fold(0.0, f64::max) * 10f64.powf(-FAINT / 10.0);
    seconds.retain(|s| s[1] > least);
    let of = |of: fn(&[f64; 3]) -> f64| seconds.iter().map(of).collect::<Vec<_>>();
    let over = percentile(&of(|s| db(s[0] / s[1])), 10.0);
    (over, percentile(&of(|s| s[2] / (s[0] * s[1]).sqrt().max(1e-12)), 90.0))
}
