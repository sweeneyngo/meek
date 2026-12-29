use super::{HOP, MixPlan, SR, Serialize, median, rounded};

/// Relative to the planned vocal fader. Never written into the importer's envelope.
#[derive(Debug, PartialEq, Serialize)]
pub struct Section {
    pub start: usize,
    pub end: usize,
    pub backing_change_db: f64,
    pub vocal_change_db: f64,
    pub audition_db: f64,
}

const WIDTH: usize = 4 * SR / HOP;

pub(super) fn compare(plan: &MixPlan, v: &[f64], b: &[f64], gate: f64) -> Vec<Section> {
    // Only use paired frames in accepted phrases. Gaps cannot count toward persistence.
    let mut blocks = vec![Vec::new(); v.len().min(b.len()) / WIDTH];
    for &[start, end] in &plan.phrases {
        for i in start / HOP..(end / HOP).min(blocks.len() * WIDTH) {
            if v[i] >= gate && v[i] > -85. && b[i] > -75. {
                blocks[i / WIDTH].push((v[i], b[i]));
            }
        }
    }
    let mut levels = Vec::new();
    for (i, block) in blocks.iter().enumerate() {
        if block.len() < WIDTH / 3 {
            continue;
        }
        let med = |f: fn(&(f64, f64)) -> f64| median(&block.iter().map(f).collect::<Vec<_>>());
        levels.push((i, med(|x| x.0), med(|x| x.1), med(|x| x.1 - x.0)));
    }
    if levels.len() < 5 {
        return vec![];
    }
    let typical_v = median(&levels.iter().map(|x| x.1).collect::<Vec<_>>());
    let typical_b = median(&levels.iter().map(|x| x.2).collect::<Vec<_>>());
    let mut out = vec![];
    let mut i = 0;
    while i < levels.len() {
        let first = i;
        let dir = (levels[i].2 - typical_b).signum();
        while let Some(&(index, voice, bed, gap)) = levels.get(i) {
            if index != levels[first].0 + i - first
                || (voice - typical_v).abs() > 1.5
                || !(2.0..=12.0).contains(&((bed - typical_b) * dir))
                || (gap - plan.vocal_db + plan.instrumental_db) * dir < 1.
            {
                break;
            }
            i += 1;
        }
        if i - first >= 2 {
            let span = &levels[first..i];
            let change = median(&span.iter().map(|x| x.2).collect::<Vec<_>>()) - typical_b;
            let residual = span
                .iter()
                .map(|x| (x.3 - plan.vocal_db + plan.instrumental_db) * dir)
                .fold(f64::INFINITY, f64::min);
            let trim = (change.abs() * 0.5).min(1.5).min(residual);
            out.push(Section {
                start: span[0].0 * WIDTH * HOP,
                end: (span[span.len() - 1].0 + 1) * WIDTH * HOP,
                backing_change_db: rounded(change),
                vocal_change_db: rounded(median(&span.iter().map(|x| x.1).collect::<Vec<_>>()) - typical_v),
                audition_db: rounded(trim * dir),
            });
        }
        i = i.max(first + 1);
    }
    out
}
