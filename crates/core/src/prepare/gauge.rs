//! Published measures of a finished voice. The studies behind them are in docs/decisions/mixing-evidence.md.
use super::{Audio, SR, db, median, render::Compressor, rounded};
use crate::dsp::{EAR, Filter};
use crate::stats::percentile;

const STEP: usize = SR / 200;

/// Loudness-weighted power of every 5 ms, both channels added so opposite polarity cannot hide a phrase.
fn loudness(x: &Audio) -> Vec<f64> {
    let mut power = vec![0.; x.len() / STEP];
    let sides = if x.0[0] == x.0[1] { &x.0[..1] } else { &x.0[..] };
    for side in sides {
        let mut ear = EAR.map(Filter::new);
        for (p, part) in power.iter_mut().zip(side.chunks_exact(STEP)) {
            // The offset is far below hearing. It keeps the filters out of slow subnormal numbers in silence.
            let sum: f64 = part
                .iter()
                .map(|&s| ear.iter_mut().fold(f64::from(s) + 1e-15, |s, f| f.next(s)).powi(2))
                .sum();
            *p += sum / (STEP * sides.len()) as f64;
        }
    }
    power
}

/// Loudness Dynamic Range (Skovenborg 2012): how far a 25 ms loudness reading jumps above a 3 s one, as the 95th
/// percentile. Less is steadier. It matched what listeners call fine dynamics best of six measures, and AA's tests
/// found that it follows compression and ignores room, echo and EQ. None with under two seconds of voice.
pub fn steadiness(voice: &Audio) -> Option<f64> {
    let hold = |ms: f64| 1. - (-5. / ms).exp();
    let (quick, slow) = (hold(25.), hold(3000.));
    let (mut fast, mut long) = (0., 0.);
    let pairs: Vec<[f64; 2]> = loudness(voice)
        .into_iter()
        .map(|p| {
            fast += quick * (p - fast);
            long += slow * (p - long);
            [db(fast + 1e-11), db(long + 1e-11)]
        })
        .skip(600)
        .collect();
    if pairs.is_empty() {
        return None;
    }
    let gate = percentile(&pairs.iter().map(|p| p[0]).collect::<Vec<_>>(), 95.) - 25.;
    let jumps: Vec<f64> = pairs.iter().filter(|p| p[0] > gate).map(|p| p[0] - p[1]).collect();
    (jumps.len() > 400).then(|| rounded(percentile(&jumps, 95.)))
}

/// Relative reverb loudness (De Man, McNally and Reiss 2017): momentary loudness of the added space minus that of the
/// voice without it, averaged over 400 ms windows while the voice is singing.
pub fn reverb(direct: &Audio, space: &Audio) -> Option<f64> {
    let momentary = |x: &Audio| -> Vec<f64> {
        let power = loudness(x);
        power
            .windows(80)
            .step_by(20)
            .map(|w| db(w.iter().sum::<f64>() / 80. + 1e-12))
            .collect()
    };
    let (dry, wet) = (momentary(direct), momentary(space));
    let gate = percentile(if dry.is_empty() { &[0.] } else { &dry }, 95.) - 20.;
    let gaps: Vec<f64> = dry.iter().zip(&wet).filter(|(d, _)| **d > gate).map(|(d, w)| w - d).collect();
    (gaps.len() >= 30).then(|| rounded(gaps.iter().sum::<f64>() / gaps.len() as f64))
}

/// Attack and release in milliseconds from how spiky the voice is (Giannoulis 2013, Ma 2015): 160 and 2000 divided by
/// the squared crest factor, both read with 200 ms smoothing. REAPER's compressor keeps one setting, so this is the
/// typical value over the parts loud enough to be turned down.
pub fn timing(x: &Audio, compressor: &Compressor) -> [f64; 2] {
    let keep = (-1. / (0.2 * SR as f64)).exp();
    let (mut peak, mut mean) = (0_f64, 0_f64);
    let least = 10f64.powf(compressor.threshold_db / 10.);
    let mut crests = vec![];
    for (i, (l, r)) in x.0[0].iter().zip(&x.0[1]).enumerate() {
        let power = (f64::from(l + r) / 2.).powi(2);
        mean = keep * mean + (1. - keep) * power;
        peak = power.max(keep * peak + (1. - keep) * power);
        if i % STEP == 0 && mean > least {
            crests.push(peak / mean);
        }
    }
    if crests.len() < 200 {
        return [compressor.attack_ms, compressor.release_ms];
    }
    let spiky = median(&crests);
    [(160. / spiky).clamp(5., 40.).round(), (400. / spiky).round().clamp(12., 80.) * 5.]
}
