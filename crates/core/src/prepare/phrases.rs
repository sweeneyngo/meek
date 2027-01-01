//! Even out loud and soft phrases on the clip, before the rides and every insert, as an engineer does by hand.
use super::{Audio, Deserialize, HOP, MixPlan, SR, Serialize, amp, median, watch::ride_gain};

/// One phrase and the clip gain that holds from its start to its end.
#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Level {
    pub start: usize,
    pub end: usize,
    pub gain_db: f64,
}

/// For every dB a phrase stood out, an engineer's mixes of ten songs by one real singer took back 0.41 dB, with
/// compression included. Leveling after this step takes back the rest.
const SHARE: f64 = 0.3;
/// The usual limit of a vocal rider is 6 dB. Most moves engineers describe stay under 3 dB.
pub(super) const MOST_DB: f64 = 4.;
/// Phrases this close together are sung as one.
const BREAK: usize = 3 * SR / 10;
const LEAST: usize = SR / 2;
const LONG: usize = 6 * SR;
/// A long stretch may split only where the voice falls this far under its usual level.
const DIP_DB: f64 = 6.;
/// A short clip cannot show what is usual for the song.
const ENOUGH: usize = 30 * SR;
const FEWEST: usize = 8;
/// Nothing smaller than this is worth an envelope.
const LEAST_DB: f64 = 0.5;

/// Sung stretches without a real pause. Long ones split where the voice dips.
fn stretches(phrases: &[[usize; 2]], voice: &[f64]) -> Vec<[usize; 2]> {
    let mut joined: Vec<[usize; 2]> = vec![];
    for &[a, z] in phrases {
        match joined.last_mut() {
            Some(last) if a < last[1] + BREAK => last[1] = z,
            _ => joined.push([a, z]),
        }
    }
    let mut out = vec![];
    for [mut a, z] in joined {
        while z - a > LONG {
            let all = &voice[(a / HOP).min(voice.len())..(z / HOP).min(voice.len())];
            if all.is_empty() {
                break;
            }
            let dip = median(all) - DIP_DB;
            let (from, last) = ((a + 5 * SR / 2) / HOP, ((z - 5 * SR / 2) / HOP).min(voice.len()));
            // Look around four seconds in, then further on. A held note never splits.
            let cut = (1..)
                .map(|n| from + n * 3 * SR / HOP)
                .take_while(|to| to - 3 * SR / HOP < last)
                .find_map(|to| {
                    (from..to.min(last))
                        .min_by(|&x, &y| voice[x].total_cmp(&voice[y]))
                        .filter(|&i| voice[i] <= dip)
                });
            let Some(cut) = cut else { break };
            out.push([a, cut * HOP]);
            a = cut * HOP;
        }
        out.push([a, z]);
    }
    out.retain(|[a, z]| z - a >= LEAST);
    out
}

pub(super) fn even(p: &mut MixPlan, voice: &[f64], gate: f64) {
    let ridden = ride_gain(voice.len() * HOP, &p.rides);
    let level = |[a, z]: [usize; 2]| {
        let sung: Vec<_> = (a / HOP..(z / HOP).min(voice.len()))
            .filter(|&i| voice[i] >= gate && voice[i] > -85.)
            .map(|i| voice[i] + 20. * f64::from(ridden[i * HOP + HOP / 2]).log10())
            .collect();
        (sung.len() * HOP >= LEAST / 2).then(|| median(&sung))
    };
    let found: Vec<_> = stretches(&p.phrases, voice)
        .into_iter()
        .filter_map(|s| level(s).map(|l| (s, l)))
        .collect();
    if found.len() < FEWEST || found.iter().map(|([a, z], _)| z - a).sum::<usize>() < ENOUGH {
        return;
    }
    let usual = median(&found.iter().map(|f| f.1).collect::<Vec<_>>());
    let gain = |l: f64| ((usual - l) * SHARE * 10.).round().clamp(-10. * MOST_DB, 10. * MOST_DB) / 10.;
    let levels: Vec<_> = found
        .iter()
        .map(|&([start, end], l)| Level {
            start,
            end,
            gain_db: gain(l) + 0.,
        })
        .collect();
    let moved = levels.iter().filter(|l| l.gain_db.abs() >= LEAST_DB).count();
    if moved == 0 {
        return;
    }
    let (low, high) = levels.iter().fold((0f64, 0f64), |(a, z), l| (a.min(l.gain_db), z.max(l.gain_db)));
    p.reasons.push(format!(
        "{moved} of {} phrases moved by {low:+.1} to {high:+.1} dB on the clip. Each gives back 0.3 dB for every dB it is louder or softer than usual for this song. Bypass the clip's volume envelope if the contrast is deliberate.",
        levels.len()
    ));
    p.phrase_levels = levels;
}

/// The clip envelope: each level holds through its phrase and moves to the next in the pause between them.
pub fn points(levels: &[Level]) -> Vec<(usize, f64)> {
    let Some(first) = levels.first() else { return vec![] };
    let mut out = vec![(0, first.gain_db)];
    for w in levels.windows(2) {
        let (pause, middle) = (w[1].start - w[0].end, usize::midpoint(w[0].end, w[1].start));
        // At least 50 ms each way, and never longer than 150 ms.
        let half = (pause / 2).clamp(SR / 20, 3 * SR / 20);
        out.push((middle - half, w[0].gain_db));
        out.push((middle + half, w[1].gain_db));
    }
    out
}

/// The clip gain for every sample. Straight lines between the points, as REAPER draws them.
pub(super) fn clip_gain(length: usize, levels: &[Level]) -> Vec<f32> {
    let points = points(levels);
    let mut gain = Vec::with_capacity(length);
    for w in points.windows(2) {
        let ((a, from), (z, to)) = ((w[0].0, amp(w[0].1)), (w[1].0, amp(w[1].1)));
        gain.extend((a..z.min(length)).map(|i| (from + (to - from) * (i - a) as f64 / (z - a) as f64) as f32));
    }
    gain.resize(length, points.last().map_or(1., |p| amp(p.1) as f32));
    gain
}

/// Clip gain and rides together: what the first insert hears.
pub(super) fn before_inserts(length: usize, p: &MixPlan) -> Vec<f32> {
    let mut gain = ride_gain(length, &p.rides);
    if !p.phrase_levels.is_empty() {
        gain.iter_mut().zip(clip_gain(length, &p.phrase_levels)).for_each(|(g, c)| *g *= c);
    }
    gain
}

/// Sample peak of the voice with the clip gain and lifts applied.
pub(super) fn peak(v: &Audio, p: &MixPlan) -> f64 {
    let plain = super::rides::peak(v, &p.rides);
    if p.phrase_levels.is_empty() {
        return plain;
    }
    let gain = before_inserts(v.len(), p);
    v.0.iter()
        .flat_map(|side| side.iter().zip(&gain))
        .fold(0f64, |top, (x, g)| top.max(f64::from((x * g).abs())))
}

pub(super) fn valid(levels: &[Level], limit: usize) -> bool {
    let mut last = 0;
    levels.iter().all(|l| {
        let ok = l.start >= last && l.end >= l.start + LEAST && l.end <= limit && l.gain_db.abs() <= MOST_DB;
        last = l.end;
        ok
    })
}
