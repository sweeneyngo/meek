//! Which notes a voice sings, to tell whether you sing in the original's key. The off-vocal is in that one, and no setting moves it.

use std::f64::consts::PI;

use realfft::RealFftPlanner;

use crate::dsp::{Audio, SR, par_chunks};
use crate::stats::{argmax, db, peak, percentile};

/// Steps in an octave, two for each half tone. Which octave a note is in counts for nothing.
const STEPS: usize = 24;
/// A moment, ten in a second, and the stretch around its middle that is listened to, in samples.
const MOMENT: usize = SR / 10;
const SIZE: usize = 8192;
/// From where to where notes and their first overtones are, in Hz.
const FROM: f64 = 110.0;
const TO: f64 = 1760.0;
/// A moment this far under the loud ones has no note, in dB. What hums in the rests has one, and it is nobody's key.
const UNSUNG: f64 = 25.0;
/// The notes of a moment are 1 long together, and this in a byte.
const ONE: f64 = 127.0;
/// Somebody sings in another key from this many half tones on. Less is out of tune.
const ANOTHER: f64 = 0.7;
/// Two voices sing the same notes in some key if they are this much alike there, from 0 to 1, and this much less in every other.
/// Voices with other notes came to 0.19 at most, and the same with another singer to 0.4 and more.
const ALIKE: f64 = 0.3;
const CLEARER: f64 = 0.2;
/// A voice that is on one note for more than this share of the time, as in rap, is as much alike in any key.
const ONE_NOTE: f64 = 0.6;
/// So many moments that both sing say nothing yet.
const FEW: usize = 100;

/// How strong each of `STEPS` notes is from moment to moment, against the others of the same moment. All 0 where nothing sounds.
/// In bytes, because a song keeps them: a minute is 14 kB.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notes(Vec<[i8; STEPS]>);

impl Notes {
    pub fn of(voice: &Audio) -> Notes {
        let bins: Vec<(usize, usize, f64)> = (1..SIZE / 2)
            .map(|k| (k, (k * SR) as f64 / SIZE as f64))
            .filter(|(_, hz)| (FROM..=TO).contains(hz))
            .map(|(k, hz)| {
                let step = STEPS as f64 * (hz / 440.0).log2();
                (k, step.floor().rem_euclid(STEPS as f64) as usize, step - step.floor())
            })
            .collect();
        let window: Vec<f64> = (0..SIZE).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f64 / SIZE as f64).cos()).collect();
        let forward = RealFftPlanner::<f64>::new().plan_fft_forward(SIZE);
        let power = |m: usize| {
            voice
                .0
                .iter()
                .flat_map(|side| &side[m * MOMENT..(m + 1) * MOMENT])
                .map(|&v| f64::from(v).powi(2))
                .sum::<f64>()
        };
        let level: Vec<f64> = (0..voice.len() / MOMENT).map(|m| db(power(m) / MOMENT as f64)).collect();
        let least = percentile(&level, 95.0) - UNSUNG;
        let moments = par_chunks(level.len(), |range| {
            let (mut wave, mut spectrum) = (forward.make_input_vec(), forward.make_output_vec());
            range
                .map(|m| {
                    if level[m] <= least {
                        return [0; STEPS];
                    }
                    for (i, (x, w)) in wave.iter_mut().zip(&window).enumerate() {
                        let at = (m * MOMENT + MOMENT / 2 + i).checked_sub(SIZE / 2);
                        let one = |side: &Vec<f32>| at.and_then(|at| side.get(at)).map_or(0.0, |&v| f64::from(v));
                        *x = w * (one(&voice.0[0]) + one(&voice.0[1])) / 2.0;
                    }
                    if forward.process(&mut wave, &mut spectrum).is_err() {
                        return [0; STEPS];
                    }
                    let mut sums = [1e-3; STEPS];
                    for &(k, step, part) in &bins {
                        let strong = spectrum[k].norm();
                        sums[step] += strong * (1.0 - part);
                        sums[(step + 1) % STEPS] += strong * part;
                    }
                    let level = sums.map(f64::ln);
                    let mean = level.iter().sum::<f64>() / STEPS as f64;
                    let wide = level.iter().map(|l| (l - mean).powi(2)).sum::<f64>().sqrt().max(1e-9);
                    level.map(|l| (ONE * (l - mean) / wide).round() as i8)
                })
                .collect::<Vec<_>>()
        });
        Notes(moments.concat())
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        self.0.as_flattened().iter().map(|&x| x as u8).collect()
    }

    pub fn from_bytes(bytes: &[u8]) -> Notes {
        Notes(bytes.chunks_exact(STEPS).map(|m| std::array::from_fn(|k| m[k] as i8)).collect())
    }

    /// By how many half tones `yours` is higher than these, if it is another key. An octave is the same one, so it is 6 at most.
    pub fn moved(&self, yours: &Notes) -> Option<f64> {
        let sounds = |m: &[i8; STEPS]| m.iter().any(|&x| x != 0);
        let both: Vec<_> = self.0.iter().zip(&yours.0).filter(|(a, b)| sounds(a) && sounds(b)).collect();
        if both.len() < FEW || self.is_one_note() || yours.is_one_note() {
            return None;
        }
        let turned = |by: usize| -> f64 {
            let one =
                |(a, b): &(&[i8; STEPS], &[i8; STEPS])| (0..STEPS).map(|k| i32::from(a[k]) * i32::from(b[(k + by) % STEPS])).sum::<i32>();
            both.iter().map(|two| f64::from(one(two))).sum::<f64>() / (ONE * ONE * both.len() as f64)
        };
        let all: Vec<f64> = (0..STEPS).map(turned).collect();
        let best = argmax(&all);
        let far = |k: usize| k.abs_diff(best).min(STEPS - k.abs_diff(best)) > 2;
        let next = (0..STEPS).filter(|&k| far(k)).map(|k| all[k]).fold(f64::NEG_INFINITY, f64::max);
        if all[best] < ALIKE || all[best] - next < CLEARER {
            return None;
        }
        let around = [STEPS - 1, 0, 1].map(|by| all[(best + by) % STEPS]);
        let steps = best as f64 + peak(&around, 1) - 1.0;
        let half_tones = if steps > STEPS as f64 / 2.0 { steps - STEPS as f64 } else { steps } / 2.0;
        (half_tones.abs() >= ANOTHER).then_some(half_tones)
    }

    /// Whether nearly every moment has the same strongest note, or the step beside it.
    fn is_one_note(&self) -> bool {
        let mut times = [0usize; STEPS];
        for m in &self.0 {
            if let Some((k, x)) = m.iter().enumerate().max_by_key(|(_, x)| **x)
                && *x > 0
            {
                times[k] += 1;
            }
        }
        let near = (0..STEPS)
            .map(|k| times[k] + times[(k + 1) % STEPS] + times[(k + STEPS - 1) % STEPS])
            .max();
        near.unwrap_or(0) as f64 > ONE_NOTE * times.iter().sum::<usize>() as f64
    }
}
