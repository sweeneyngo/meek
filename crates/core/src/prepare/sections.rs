use super::{HOP, MixPlan, SR, Serialize, median, rounded};

/// Relative to the planned vocal fader. Never written into the importer's envelope.
#[derive(Debug, PartialEq, Serialize)]
pub struct Section {
    pub basis: &'static str,
    pub start: usize,
    pub end: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence_start: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence_end: Option<usize>,
    pub backing_change_db: f64,
    pub vocal_change_db: f64,
    /// First or last second's backing change vs typical, only when it
    /// opposes a backing-based audition. Neither value moves the ramp.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opposing_start_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opposing_end_db: Option<f64>,
    /// First four-second block with the smallest gap after static faders.
    pub min_gap_start: usize,
    pub min_gap_db: f64,
    pub audition_db: f64,
    /// Alternative suggestions at this midpoint with 1, 2 or 3 s of leading
    /// silence on the block clock. None means no audition covered that time.
    pub shifted_auditions_db: [Option<f64>; 3],
}

const WIDTH: usize = 4 * SR / HOP;
pub(super) const MAX_LIFT_DB: f64 = 9.;
const DEEP_DB: f64 = 6.;
// A deeper drop than this may be a different part or a missing take.
const MAX_DROP_DB: f64 = 16.;

// Select by position, not by paired-frame count. A gap must not pull
// evidence from the next second into the ramp's listening cue.
fn opposing_backing(block: &[(f64, f64, usize)], second: usize, typical: f64, direction: f64) -> Option<f64> {
    const SECOND: usize = SR / HOP;
    let bed: Vec<_> = block.iter().filter(|x| x.2 / SECOND == second).map(|x| x.1).collect();
    if bed.len() * 3 < SECOND {
        return None;
    }
    let change = rounded(median(&bed) - typical);
    (change * direction < 0.).then_some(change)
}

// Qualify on whole blocks first. At each outer edge, skip up to two
// seconds in half-second steps until paired vocal activity supports the
// same shift. Gaps keep their positions, even in a sparse phrase.
fn inset(block: &[(f64, f64, usize)], typical: f64, direction: f64, from_end: bool, floor: f64) -> usize {
    const STEP: usize = WIDTH / 8;
    for step in 0..4 {
        let slice = if from_end { 7 - step } else { step };
        let voice: Vec<_> = block.iter().filter(|x| x.2 / STEP == slice).map(|x| x.0).collect();
        if voice.len() * 3 >= STEP
            && (floor..=if direction > 0. { MAX_DROP_DB } else { 12. }).contains(&((typical - median(&voice)) * direction))
        {
            return step * STEP * HOP;
        }
    }
    4 * STEP * HOP
}

pub(super) fn compare(plan: &MixPlan, v: &[f64], b: &[f64], gate: f64) -> Vec<Section> {
    let mut sections = on_grid(plan, v, b, gate, 0);
    if sections.is_empty() {
        return sections;
    }
    // Only regroup the paired evidence. Do not move the audio, recompute
    // faders or promote suggestions that appear on an alternate grid.
    for seconds in 1..=3 {
        let other = on_grid(plan, v, b, gate, seconds * SR / HOP);
        for section in &mut sections {
            let mid = section.start.midpoint(section.end) + seconds * SR;
            let index = other.partition_point(|s| s.end <= mid);
            if let Some(candidate) = other.get(index).filter(|s| s.start <= mid) {
                section.shifted_auditions_db[seconds - 1] = Some(candidate.audition_db);
            }
        }
    }
    sections
}

// A take recorded much lower stays low while the backing drifts a little.
// Join its blocks, plus any single block where the backing also breaks.
// Lifting less than the full drop keeps it below the song's typical voice.
fn deep_drops(levels: &[(usize, f64, f64, f64)], typical_v: f64, typical_b: f64, trim: f64) -> Vec<(usize, usize)> {
    let low = |x: &(usize, f64, f64, f64)| (DEEP_DB..=MAX_DROP_DB).contains(&(typical_v - x.1));
    let supported = |x: &(usize, f64, f64, f64)| low(x) && (x.2 - typical_b).abs() <= 3. && x.3 - trim >= 1.;
    let mut out = Vec::new();
    let mut i = 0;
    while i < levels.len() {
        let first = i;
        let next_to = |a: usize, b: usize| levels.get(b).is_some_and(|x| x.0 == levels[a].0 + b - a);
        while i < levels.len() && next_to(first, i) {
            let bridge = || i > first && low(&levels[i]) && supported(&levels[i - 1]) && next_to(first, i + 1) && supported(&levels[i + 1]);
            if !(supported(&levels[i]) || bridge()) {
                break;
            }
            i += 1;
        }
        if i - first >= 2 {
            out.push((first, i));
        }
        i = i.max(first + 1);
    }
    out
}

fn on_grid(plan: &MixPlan, v: &[f64], b: &[f64], gate: f64, prefix: usize) -> Vec<Section> {
    // Only use paired frames in accepted phrases. The prefix and gaps
    // cannot count toward persistence. Drop incomplete trailing blocks.
    let mut blocks = vec![Vec::new(); (v.len().min(b.len()) + prefix) / WIDTH];
    let limit = (blocks.len() * WIDTH).saturating_sub(prefix);
    for &[start, end] in &plan.phrases {
        for i in start / HOP..(end / HOP).min(limit) {
            if v[i] >= gate && v[i] > -85. && b[i] > -75. {
                let at = i + prefix;
                blocks[at / WIDTH].push((v[i], b[i], at % WIDTH));
            }
        }
    }
    let mut levels = Vec::new();
    for (i, block) in blocks.iter().enumerate() {
        if block.len() < WIDTH / 3 {
            continue;
        }
        let med = |f: fn(&(f64, f64, usize)) -> f64| median(&block.iter().map(f).collect::<Vec<_>>());
        levels.push((i, med(|x| x.0), med(|x| x.1), med(|x| x.1 - x.0)));
    }
    if levels.len() < 5 {
        return vec![];
    }
    let typical_v = median(&levels.iter().map(|x| x.1).collect::<Vec<_>>());
    let typical_b = median(&levels.iter().map(|x| x.2).collect::<Vec<_>>());
    let mut occupied = vec![false; levels.len()];
    let mut spans = Vec::new();
    let deep = deep_drops(&levels, typical_v, typical_b, plan.vocal_db - plan.instrumental_db);
    for &(start, end) in &deep {
        spans.push((start, end, true, 1., None));
        occupied[start..end].fill(true);
    }
    let mut i = 0;
    while i < levels.len() {
        let first = i;
        // Only one source may move. The reference must stay stable in
        // every block, so a shared lift cannot justify a vocal correction.
        let vocal = (levels[i].1 - typical_v).abs() >= 2.;
        let shifts = |voice: f64, bed: f64| {
            if vocal {
                (typical_v - voice, bed - typical_b)
            } else {
                (bed - typical_b, voice - typical_v)
            }
        };
        let dir = shifts(levels[i].1, levels[i].2).0.signum();
        while let Some(&(index, voice, bed, gap)) = levels.get(i) {
            let (change, reference) = shifts(voice, bed);
            if occupied[i]
                || index != levels[first].0 + i - first
                || reference.abs() > 1.5
                || !(2.0..=12.0).contains(&(change * dir))
                || (gap - plan.vocal_db + plan.instrumental_db) * dir < 1.
            {
                break;
            }
            i += 1;
        }
        if i - first >= 2 {
            spans.push((first, i, vocal, dir, None));
        }
        i = i.max(first + 1);
    }

    // Keep the original sustained sections first. An isolated uneven pair
    // needs stable backing and a full 2 dB mean shift across both blocks.
    for &(start, end, ..) in &spans {
        occupied[start..end].fill(true);
    }
    for (first, pair) in levels.windows(2).enumerate() {
        if occupied[first] || occupied[first + 1] || pair[0].0 + 1 != pair[1].0 {
            continue;
        }
        let dir = (typical_v - pair[0].1).signum();
        let [a, b] = [pair[0], pair[1]].map(|row| (typical_v - row.1) * dir);
        let weak = a.min(b);
        if !(1.0..2.0).contains(&weak) || a.max(b) > 12. || a + b < 4. {
            continue;
        }
        if pair
            .iter()
            .all(|row| (row.2 - typical_b).abs() <= 1. && (row.3 - plan.vocal_db + plan.instrumental_db) * dir >= 1.)
        {
            spans.push((first, first + 2, true, dir, Some(weak)));
            occupied[first..first + 2].fill(true);
        }
    }
    spans.sort_by_key(|s| s.0);
    let mut out = Vec::new();
    'section: for (first, i, vocal, dir, weaker) in spans {
        let span = &levels[first..i];
        let backing_change = median(&span.iter().map(|x| x.2).collect::<Vec<_>>()) - typical_b;
        let vocal_change = median(&span.iter().map(|x| x.1).collect::<Vec<_>>()) - typical_v;
        let change = if vocal { vocal_change } else { backing_change };
        let is_deep = deep.contains(&(first, i));
        let (weakest, residual) = span
            .iter()
            // A bridged backing break does not limit the lift around it.
            .filter(|x| !is_deep || (x.2 - typical_b).abs() <= 3.)
            .map(|x| (x.0, (x.3 - plan.vocal_db + plan.instrumental_db) * dir))
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .expect("a section has at least two blocks");
        let trim = if let Some(limit) = weaker {
            limit * 0.5
        } else {
            // A long passage where only the voice drops can bury the words.
            // Past 6 dB, leave 3 dB of the drop. Other moves stay small.
            let half = change.abs() * 0.5;
            let trim = if vocal && dir > 0. {
                half.max(change.abs() - 3.).min(MAX_LIFT_DB)
            } else {
                half.min(1.5)
            };
            trim.min(residual)
        };
        let left = span[0].0;
        let right = span[span.len() - 1].0;
        let evidence_start = left * WIDTH * HOP;
        let evidence_end = (right + 1) * WIDTH * HOP;
        let (mut start, mut end) = (evidence_start, evidence_end);
        if vocal {
            let floor = if weaker.is_some() { 1. } else { 2. };
            start += inset(&blocks[left], typical_v, dir, false, floor);
            end -= inset(&blocks[right], typical_v, dir, true, floor);
        }
        // Four-second medians can hide a word already on the wrong side of
        // the proposed move. Require half a second of consecutive opposing
        // evidence, crossing block edges but never bridging unpaired hops.
        let mut opposed = 0;
        let mut next = 0;
        for (index, block) in blocks[left..=right].iter().enumerate() {
            for &(voice, bed, offset) in block {
                let frame = ((left + index) * WIDTH + offset) * HOP;
                let gap = bed - voice - plan.vocal_db + plan.instrumental_db;
                if !is_deep && (start..end).contains(&frame) && gap * dir <= -1. {
                    opposed = if frame == next { opposed + HOP } else { HOP };
                    if opposed >= SR / 2 {
                        continue 'section;
                    }
                    next = frame + HOP;
                }
            }
        }
        let refined = (start, end) != (evidence_start, evidence_end);
        let (opposing_start_db, opposing_end_db) = if !vocal && prefix == 0 {
            (
                opposing_backing(&blocks[left], 0, typical_b, dir),
                opposing_backing(&blocks[right], 3, typical_b, dir),
            )
        } else {
            (None, None)
        };
        out.push(Section {
            basis: if vocal { "vocal" } else { "backing" },
            start,
            end,
            evidence_start: refined.then_some(evidence_start),
            evidence_end: refined.then_some(evidence_end),
            backing_change_db: rounded(backing_change),
            vocal_change_db: rounded(vocal_change),
            opposing_start_db,
            opposing_end_db,
            min_gap_start: weakest * WIDTH * HOP,
            min_gap_db: rounded(residual),
            audition_db: rounded(trim * dir),
            shifted_auditions_db: [None; 3],
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::opposing_backing;

    #[test]
    fn sparse_edge_stays_on_its_own_clock_and_ignores_display_ties() {
        // Only 33 paired hops in the first second, followed by a full second.
        // Even a louder vocal leaves the comparison with typical backing unchanged.
        let mut block: Vec<_> = (67..200).map(|i| (-10., -18., i)).collect();
        assert_eq!(opposing_backing(&block, 0, -20., -1.), None);
        block.insert(0, (-10., -18., 0));
        assert_eq!(opposing_backing(&block, 0, -20., -1.), Some(2.));
        assert_eq!(opposing_backing(&block, 0, -20., 1.), None);
        assert_eq!(opposing_backing(&block, 0, -18.004, -1.), None);
        assert_eq!(opposing_backing(&block, 3, -20., -1.), None);
    }
}
