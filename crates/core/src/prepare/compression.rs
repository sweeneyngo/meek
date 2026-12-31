//! Optional leveling looks at the signal after pre-FX rides and before inserts or faders.
use super::{Audio, HOP, Observation, Ride, SR, Serialize, deess::Selection, foundation::hop_rms, median, rounded};
use crate::stats::percentile;

/// Typical finished records move 9.2 dB by the same measure in the development set and 6.9 dB in artists held
/// back from it. This sits between. A steadier voice only gets flatter with more compression.
const TYPICAL_RANGE_DB: f64 = 7.5;

#[derive(Default)]
pub(super) struct Drive {
    // Only bin indices are relative. Keep hop positions on the project clock,
    // including gaps between phrases and any hops excluded from crest evidence.
    origin: Option<usize>,
    levels: Vec<f64>,
    untreated: Vec<Vec<(usize, f64)>>,
}

#[derive(Default)]
pub(super) struct Leveling {
    pub frames: usize,
    pub range_db: Option<f64>,
    pub below_gate_dbfs: Option<f64>,
    pub active: usize,
    pub peaks: usize,
    pub first_peak_start: Option<usize>,
    pub threshold: Option<f64>,
    pub ratio: Option<f64>,
    pub leveling_check: Option<LevelingCheck>,
    pub estimated_crest_reduction_db: Option<f64>,
}

/// Dry vocal ranges for checking release on the plan clock. The drop compares
/// the quietest peak block to the loudest block of the softer sound.
/// If no cue qualifies on whole seconds, the audition alone can recheck
/// local contrast in a one-second window offset by half a second. All four
/// peak hops must rise independently of the backing in this fallback.
#[derive(Debug, Serialize, PartialEq)]
pub struct LevelingCheck {
    pub peak: [usize; 2],
    pub recovery: [usize; 2],
    pub drop_db: f64,
}

// A 40 ms rise followed by 40 ms of softer singing within the 125 ms
// release. Search across second boundaries but never across missing hops.
// For equal peak floors (0.01 dB), try shorter transitions first, then earlier times.
fn release_check(
    frames: &[(usize, f64)],
    qualifies: impl Fn(&[(usize, f64)]) -> bool,
    threshold: f64,
    bed_end: usize,
) -> Option<LevelingCheck> {
    let mut best = None;
    let mut strongest = f64::NEG_INFINITY;
    for gap in 0..=6 {
        for section in frames.windows(8 + gap) {
            let first = section[0].0;
            let next = section[4 + gap].0;
            if section[7 + gap].0 != first + (7 + gap) * HOP || next + 4 * HOP > bed_end {
                continue;
            }
            let floor = section[..4].iter().map(|f| f.1).fold(f64::INFINITY, f64::min);
            if floor <= threshold || rounded(floor) <= strongest {
                continue;
            }
            let ceiling = section[4 + gap..].iter().map(|f| f.1).fold(f64::NEG_INFINITY, f64::max);
            if ceiling < threshold && floor - ceiling >= 6. && qualifies(&section[..4]) {
                strongest = rounded(floor);
                best = Some(LevelingCheck {
                    peak: [first, first + 4 * HOP],
                    recovery: [next, next + 4 * HOP],
                    drop_db: rounded(floor - ceiling),
                });
            }
        }
    }
    best
}

#[derive(Clone, Copy)]
struct SectionLift {
    bed_ref: f64,
    amount: f64,
}

fn rises_together(vocal_rise: f64, bed_rise: f64) -> bool {
    bed_rise >= 3. && vocal_rise - bed_rise < 3.
}

// Centered spectra can smear a sharp backing change into adjacent hops.
// Compare the same complete 10 ms windows as the vocal, with a separate
// baseline. Never combine votes from different measurements within a peak.
fn aligned_crest(frames: &[(usize, f64)], typical: f64, threshold: f64, audio: &Audio, bed_end: usize) -> bool {
    if frames.last().is_none_or(|f| f.0 + HOP > bed_end.min(audio.len())) {
        return false;
    }
    let bed: Vec<_> = frames.iter().map(|f| hop_rms(audio, f.0)).collect();
    let baseline = median(&bed);
    if baseline <= -75. {
        return false;
    }
    let mut count = 0;
    for (&(_, vocal), level) in frames.iter().zip(bed) {
        if vocal - typical >= 3. && vocal > threshold {
            if !rises_together(vocal - typical, level - baseline) {
                return false;
            }
            count += 1;
        }
    }
    count >= 4
}

// Only discount a crest if every strong hop rises with the backing.
// Keep the original vocal distribution for drive, thresholds and ratios.
fn shared_crest(
    frames: &[(usize, f64)],
    typical: f64,
    threshold: f64,
    crest: f64,
    backing: &[f32],
    bed_end: usize,
    sections: &[SectionLift],
) -> bool {
    if frames.last().is_none_or(|f| f.0 + HOP > bed_end) {
        return false;
    }
    // Drive receives only hops that passed the paired activity gate.
    let bed: Vec<_> = frames.iter().map(|f| super::db(f64::from(backing[f.0 / HOP]))).collect();
    let baseline = median(&bed);
    let mut count = 0;
    let mut shared_accent = true;
    let mut bed_floor = f64::INFINITY;
    for (&(_, vocal), level) in frames.iter().zip(bed) {
        if vocal - typical >= 3. && vocal > threshold {
            let rise = level - baseline;
            shared_accent &= rises_together(vocal - typical, rise);
            bed_floor = bed_floor.min(level);
            count += 1;
        }
    }
    // The backing can dip under a word even when its one-second median
    // is high. Cap each grid's discount against its own backing reference.
    if count < 4 {
        return false;
    }
    shared_accent
        || sections.iter().any(|section| {
            let rise = bed_floor - section.bed_ref;
            rise >= 2. && crest - section.amount.min(rise) <= threshold
        })
}

// Estimate the part of a crest's absolute level shared with a louder section.
// Require two consecutive four-second blocks, as for section auditions, and
// confirm backing activity in the peak second itself. Never adjust the audio.
fn shared_lifts(seconds: &[Vec<(usize, f64)>], origin: usize, backing: &[f32], bed_end: usize) -> Vec<Vec<SectionLift>> {
    let mut lifts = vec![Vec::new(); seconds.len()];
    let bed = |start: usize| super::db(f64::from(backing[start / HOP]));
    // Stagger the grid to avoid splitting a lift equally across two edges.
    for offset in 0..seconds.len().min(4) {
        let mut blocks = Vec::new();
        for (index, group) in seconds[offset..].chunks_exact(4).enumerate() {
            if origin + (offset + (index + 1) * 4) * SR > bed_end {
                break;
            }
            let vocal: Vec<_> = group.iter().flatten().map(|f| f.1).collect();
            if vocal.len() < 4 * SR / HOP / 3 {
                continue;
            }
            let levels: Vec<_> = group.iter().flatten().map(|f| bed(f.0)).collect();
            blocks.push((index, median(&vocal), median(&levels)));
        }
        if blocks.len() < 5 {
            continue;
        }
        let voice_ref = median(&blocks.iter().map(|b| b.1).collect::<Vec<_>>());
        let bed_ref = median(&blocks.iter().map(|b| b.2).collect::<Vec<_>>());
        let common = |(_, v, b): (usize, f64, f64)| {
            let (voice, music) = (v - voice_ref, b - bed_ref);
            ((2.0..=12.).contains(&voice) && (2.0..=12.).contains(&music) && (voice - music).abs() <= 1.5).then_some(voice.min(music))
        };
        for pair in blocks.windows(2) {
            if pair[0].0 + 1 != pair[1].0 {
                continue;
            }
            let (Some(a), Some(b)) = (common(pair[0]), common(pair[1])) else {
                continue;
            };
            for (&block, amount) in pair.iter().zip([a, b]) {
                let first = offset + block.0 * 4;
                for i in first..first + 4 {
                    if seconds[i].len() >= 40 {
                        let rise = median(&seconds[i].iter().map(|f| bed(f.0)).collect::<Vec<_>>()) - bed_ref;
                        if rise >= 2. {
                            lifts[i].push(SectionLift {
                                bed_ref,
                                amount: amount.min(rise),
                            });
                        }
                    }
                }
            }
        }
    }
    lifts
}

// A few unshared blocks can let a mostly shared peak pass the ordinary
// veto. Before using it to justify a second count, require independent
// support for more than the same top decile used for a new peak.
fn independent_run(levels: &[f64], threshold: f64, start: usize, audio: &Audio, backing: &[f32]) -> bool {
    let bed: Vec<_> = (0..levels.len()).map(|i| hop_rms(audio, start + i * HOP)).collect();
    let weighted: Vec<_> = backing[start / HOP..start / HOP + levels.len()]
        .iter()
        .map(|&v| super::db(f64::from(v)))
        .collect();
    let baseline = median(&bed);
    let weighted_base = median(&weighted);
    let typical = median(levels);
    let mut run = 0;
    for (i, &level) in levels.iter().enumerate() {
        let rise = level - typical;
        if level <= threshold
            || rise < 3.
            || rises_together(rise, weighted[i] - weighted_base)
            || (baseline > -75. && rises_together(rise, bed[i] - baseline))
        {
            run = 0;
        } else {
            run += 1;
            if run > SR / HOP / 10 {
                return true;
            }
        }
    }
    false
}

// A previously counted crest can spill into the next second and raise its
// median. Retry only with two complete, untreated windows and a single
// uninterrupted high run across the join. Never shorten the drive timeline.
fn crest_after_tail(previous: &[f64], levels: &[f64], threshold: f64, backing: &[f32]) -> Option<(usize, f64, f64)> {
    const WINDOW: usize = SR / HOP;
    if previous.len() != WINDOW || levels.len() != WINDOW {
        return None;
    }
    let above = |&level: &f64| level > threshold;
    let first = previous.iter().position(above)?;
    let tail = levels.iter().take_while(|&&level| level > threshold).count();
    let prior = median(previous);
    let continued = previous[first..].iter().chain(&levels[..tail]);
    if tail == 0 || continued.clone().any(|&v| v <= threshold || v - prior < 3.) {
        return None;
    }

    let rest = &levels[tail..];
    if rest.len() < 40 {
        return None;
    }
    let crest = percentile(rest, 90.);
    let typical = median(rest);
    let a = rest.iter().position(above)?;
    let z = rest.iter().rposition(above)? + 1;
    // Require a fresh rise covering more than a full window's top decile,
    // with at least a decile of observed return on each side.
    if crest <= threshold || crest - typical < 3. || z - a <= WINDOW / 10 || a < WINDOW / 10 || rest.len() - z < WINDOW / 10 {
        return None;
    }
    let floor = rest[a..z].iter().copied().fold(f64::INFINITY, f64::min);
    let prior_floor = continued.copied().fold(f64::INFINITY, f64::min);
    if floor <= threshold
        || rest[..a].iter().any(|&v| prior_floor.min(floor) - v < 3.)
        || rest[z..].iter().any(|&v| floor - v < 3.)
        || (median(&rest[..a]) - median(&rest[z..])).abs() > 1.5
    {
        return None;
    }
    // Check the fresh rise alone. An independent tail cannot excuse a
    // shared accent. Use the quieter backing flank as the reference.
    let bed: Vec<_> = backing[tail..].iter().map(|&v| super::db(f64::from(v))).collect();
    let baseline = median(&bed[..a]).min(median(&bed[z..]));
    for i in a..z {
        if rises_together(rest[i] - typical, bed[i] - baseline) {
            return None;
        }
    }
    Some((tail, typical, crest))
}

impl Drive {
    pub fn push(&mut self, i: usize, rms_db: f64, rides: &[Ride]) {
        let start = i * HOP;
        // The caller has already checked paired activity and dry RMS.
        let origin = *self.origin.get_or_insert(start);
        let end = start + HOP;
        let next = rides.partition_point(|r| r.end <= start);
        if let Some(ride) = rides.get(next).filter(|r| r.start < end) {
            // The host interpolates the ramps in its own fader scale.
            // Only complete plateau hops have a known gain. A treated accent
            // contributes to input level, but cannot justify another correction.
            let ramp = ride.ramp();
            if start >= ride.start + ramp && end + ramp <= ride.end && rms_db + ride.gain_db >= -65. {
                self.levels.push(rms_db + ride.gain_db);
            }
            return;
        }
        self.levels.push(rms_db);
        let second = (start - origin) / SR;
        self.untreated.resize_with(second + 1, Vec::new);
        self.untreated[second].push((start, rms_db));
    }

    pub fn evaluate(mut self, deess: &Selection, notes: &[Observation], bed_end: usize, backing: &[f32], bed_audio: &Audio) -> Leveling {
        let mut result = Leveling {
            frames: self.levels.len(),
            ..Default::default()
        };
        let Some(origin) = self.origin.filter(|_| result.frames >= 300) else {
            return result;
        };
        let high = percentile(&self.levels, 85.);
        let range = high - percentile(&self.levels, 20.);
        result.range_db = Some(rounded(range));
        // Preserve the 1 dB offset down to the quietest eligible input.
        // Whole-dB steps could change a borderline crest under a common trim.
        let threshold = ((high - 1.).clamp(-37., -8.) * 10.).round() / 10.;
        let mut crests = vec![];
        let mut previous_end = None;
        let mut credited: Option<Vec<f64>> = None;
        // Leveling precedes the de-esser, so its input spread includes the
        // consonants. Only independent peaks can justify adding it.
        // A sustained rise straddling the second boundary can look like two peaks.
        // Keep it in the drive distribution but exclude it from crest evidence.
        let lifts: Vec<_> = notes.iter().filter(|n| n.kind == "sustained_lift").collect();
        let common = shared_lifts(&self.untreated, origin, backing, bed_end);
        let mut qualifies = vec![false; self.untreated.len()];
        let mut low_contrast = vec![false; self.untreated.len()];
        for (second, frames) in self.untreated.iter_mut().enumerate() {
            let previous = credited.take();
            frames.retain(|&(start, _)| {
                let next = lifts.partition_point(|n| n.end <= start);
                !deess.covers(start) && lifts.get(next).is_none_or(|n| n.start >= start + HOP)
            });
            let levels: Vec<_> = frames.iter().map(|&(_, db)| db).collect();
            if levels.len() < 40 {
                continue;
            }
            result.active += 1;
            let crest = percentile(&levels, 90.);
            let typical = median(&levels);
            low_contrast[second] = crest > threshold && crest - typical < 3.;
            let end = origin + (second + 1) * SR;
            if let Some(prior) =
                previous.filter(|_| low_contrast[second] && common[second].is_empty() && end <= bed_end.min(bed_audio.len()))
            {
                let bed = &backing[(end - SR) / HOP..end / HOP];
                if let Some((tail, baseline, recovered)) = crest_after_tail(&prior, &levels, threshold, bed) {
                    // A change of backing tone can conceal a matching rise in
                    // the weighted check. Compare aligned blocks after the
                    // same tail removal. Never expand release eligibility.
                    if !aligned_crest(&frames[tail..], baseline, threshold, bed_audio, bed_end)
                        && independent_run(&prior, threshold, end - 2 * SR, bed_audio, backing)
                    {
                        crests.push(recovered);
                    }
                }
            }
            if crest - typical >= 3.
                && crest > threshold
                && !shared_crest(frames, typical, threshold, crest, backing, bed_end, &common[second])
            {
                // Count a crest crossing a boundary only once. Its tail can
                // still locate a release check. A gap or a fall below either
                // level criterion separates the next qualifying excursion.
                let mut fresh = false;
                for &(at, level) in frames.iter() {
                    if level > threshold && level - typical >= 3. {
                        fresh |= previous_end != Some(at);
                        previous_end = Some(at + HOP);
                    }
                }
                // Retain continuity even for a shared rise. Its tail cannot
                // become a new peak just because this check withheld it.
                if aligned_crest(frames, typical, threshold, bed_audio, bed_end) {
                    continue;
                }
                qualifies[second] = true;
                if !fresh {
                    continue;
                }
                result.first_peak_start.get_or_insert(origin + second * SR);
                crests.push(crest);
                if common[second].is_empty() {
                    credited = Some(levels);
                }
            }
        }
        result.peaks = crests.len();
        if result.peaks >= 3 && result.peaks * 10 >= result.active && range >= TYPICAL_RANGE_DB {
            if high < -36. {
                result.below_gate_dbfs = Some(rounded(high));
                return result;
            }
            let ratio = rounded((1.5 + (range - 5.) / 10.).clamp(1.5, 2.));
            result.threshold = Some(threshold);
            result.ratio = Some(ratio);
            let frames: Vec<_> = self.untreated.into_iter().flatten().collect();
            let original = |peak: &[(usize, f64)]| qualifies[(peak[3].0 - origin) / SR];
            result.leveling_check = release_check(&frames, original, threshold, bed_end).or_else(|| {
                // Two loud sounds can raise the median of their one-second window.
                // Retry only a contrast miss, never a rejected shared crest.
                // Both halves must be clear of possible shared section lifts.
                let shifted = |peak: &[(usize, f64)]| {
                    let last = peak[3].0 - origin;
                    if !low_contrast[last / SR] || last < SR / 2 {
                        return false;
                    }
                    let second = (last - SR / 2) / SR;
                    let start = origin + second * SR + SR / 2;
                    if start + SR > bed_end || common[second..].iter().take(2).any(|s| !s.is_empty()) {
                        return false;
                    }
                    let a = frames.partition_point(|f| f.0 < start);
                    let z = frames.partition_point(|f| f.0 < start + SR);
                    let window = &frames[a..z];
                    if window.len() < 40 {
                        return false;
                    }
                    let levels: Vec<_> = window.iter().map(|f| f.1).collect();
                    let typical = median(&levels);
                    let crest = percentile(&levels, 90.);
                    if crest - typical < 3. || crest <= threshold {
                        return false;
                    }
                    // An unrelated independent hop elsewhere in the window
                    // cannot establish that this particular peak is unshared.
                    let bed = |frame: usize| super::db(f64::from(backing[frame / HOP]));
                    let baseline = median(&window.iter().map(|f| bed(f.0)).collect::<Vec<_>>());
                    peak.iter().all(|&(frame, level)| {
                        let vocal_rise = level - typical;
                        let bed_rise = bed(frame) - baseline;
                        vocal_rise >= 3. && (bed_rise < 3. || vocal_rise - bed_rise >= 3.)
                    })
                };
                release_check(&frames, shifted, threshold, bed_end)
            });
            // Static transfer curve at a typical qualifying crest. REAPER's
            // detector, attack, release and any upstream EQ can change this.
            result.estimated_crest_reduction_db = Some(rounded((median(&crests) - threshold) * (1. - 1. / ratio)));
        }
        result
    }
}
