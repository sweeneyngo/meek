use serde::{Deserialize, Serialize};

use crate::dsp::{FPS, NB};
use crate::features::Track;
use crate::stats::{db, mean, mean32};

const BLOCK: f64 = 0.5;
const KERNEL: f64 = 6.0;
const MIN_SECTION: f64 = 8.0;
const SAME: f64 = 0.3;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Section(pub f64, pub f64, pub String, pub f64);

fn block_features(inst: &Track) -> Vec<Vec<f64>> {
    let blk = (BLOCK * FPS) as usize;
    let n = inst.k.len() / blk;
    let mut x: Vec<Vec<f64>> = (0..n)
        .map(|j| {
            let rows = &inst.bands[j * blk..(j + 1) * blk];
            let bands: Vec<f64> = (0..NB)
                .map(|b| db(rows.iter().map(|r| f64::from(r[b])).sum::<f64>() / blk as f64))
                .collect();
            let m = mean(&bands);
            let mut row: Vec<f64> = bands.iter().map(|v| v - m).collect();
            row.push(db(mean32(&inst.k[j * blk..(j + 1) * blk])));
            row
        })
        .collect();
    for c in 0..NB + 1 {
        let col: Vec<f64> = x.iter().map(|r| r[c]).collect();
        let m = mean(&col);
        let sd = (col.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / col.len() as f64).sqrt();
        x.iter_mut().for_each(|r| r[c] = (r[c] - m) / (sd + 1e-9));
    }
    x
}

fn novelty(x: &[Vec<f64>]) -> Vec<f64> {
    let half = (KERNEL / BLOCK) as usize;
    let taper: Vec<f64> = (0..2 * half)
        .map(|i| {
            if i == 2 * half - 1 {
                2.0
            } else {
                -2.0 + i as f64 * (4.0 / (2 * half - 1) as f64)
            }
        })
        .map(|t| (-0.5 * t * t).exp())
        .collect();
    let sign = |i: usize| if i < half { -1.0 } else { 1.0 };
    let unit: Vec<Vec<f64>> = x
        .iter()
        .map(|r| {
            let norm = r.iter().map(|v| v * v).sum::<f64>().sqrt() + 1e-9;
            r.iter().map(|v| v / norm).collect()
        })
        .collect();
    let sim = |p: usize, q: usize| -> f64 {
        match (p.checked_sub(half), q.checked_sub(half)) {
            (Some(p), Some(q)) if p < x.len() && q < x.len() => unit[p].iter().zip(&unit[q]).map(|(a, b)| a * b).sum(),
            _ => 0.0,
        }
    };
    (0..x.len())
        .map(|t| {
            let mut total = 0.0;
            for i in 0..2 * half {
                for j in 0..2 * half {
                    total += sign(i) * sign(j) * taper[i] * taper[j] * sim(t + i, t + j);
                }
            }
            total
        })
        .collect()
}

fn boundaries(nov: &[f64]) -> Vec<usize> {
    let gap = (MIN_SECTION / BLOCK) as usize;
    let m = mean(nov);
    let sd = (nov.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / nov.len() as f64).sqrt();
    let mut order: Vec<usize> = (0..nov.len()).collect();
    order.sort_by(|&a, &b| nov[b].total_cmp(&nov[a]).then(b.cmp(&a)));
    let mut picked: Vec<usize> = Vec::new();
    for t in order {
        if nov[t] < m + 0.5 * sd {
            break;
        }
        if gap <= t && t + gap <= nov.len() && picked.iter().all(|&p| t.abs_diff(p) >= gap) {
            picked.push(t);
        }
    }
    picked.sort_unstable();
    picked
}

fn snap(t: f64, phrases: &[[f64; 2]]) -> f64 {
    for &[start, end] in phrases {
        if start < t && t < end {
            return if t - start <= end - t { start } else { end };
        }
    }
    t
}

fn label(x: &[Vec<f64>], cuts: &[usize]) -> Vec<String> {
    let edges: Vec<usize> = std::iter::once(0)
        .chain(cuts.iter().copied())
        .chain(std::iter::once(x.len()))
        .collect();
    let means: Vec<Vec<f64>> = edges
        .windows(2)
        .map(|w| {
            (0..x[0].len())
                .map(|c| mean(&x[w[0]..w[1]].iter().map(|r| r[c]).collect::<Vec<_>>()))
                .collect()
        })
        .collect();
    let mut names: Vec<String> = Vec::new();
    for m in &means {
        let rms = |j: usize| (means[j].iter().zip(m).map(|(a, b)| (a - b) * (a - b)).sum::<f64>() / m.len() as f64).sqrt();
        let found = (0..names.len()).find(|&j| rms(j) <= SAME).map(|j| names[j].clone());
        let distinct = names.iter().collect::<std::collections::HashSet<_>>().len();
        names.push(found.unwrap_or_else(|| char::from(b'A' + distinct as u8).to_string()));
    }
    names
}

pub fn detect(inst: &Track, phrases: &[[f64; 2]]) -> Vec<Section> {
    let x = block_features(inst);
    let cuts = boundaries(&novelty(&x));
    let names = label(&x, &cuts);
    let times: Vec<f64> = std::iter::once(0.0)
        .chain(cuts.iter().map(|&c| snap(c as f64 * BLOCK, phrases)))
        .chain(std::iter::once(inst.k.len() as f64 / FPS))
        .collect();
    annotate(inst, merge(&times, &names))
}

pub fn merge(times: &[f64], names: &[String]) -> Vec<(f64, f64, String)> {
    let mut merged: Vec<(f64, f64, String)> = Vec::new();
    for (w, name) in times.windows(2).zip(names) {
        match merged.last_mut() {
            Some(last) if &last.2 == name => last.1 = w[1],
            _ if w[1] - w[0] > 1.0 => merged.push((w[0], w[1], name.clone())),
            _ => {}
        }
    }
    merged
}

fn parse_time(s: &str) -> Option<f64> {
    let (min, sec) = match s.split_once(':') {
        Some((m, rest)) => (m, rest),
        None => ("0", s),
    };
    let digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    let sec_ok = match sec.split_once('.') {
        Some((i, f)) => digits(i) && digits(f),
        None => digits(sec),
    };
    (digits(min) && sec_ok).then(|| 60.0 * min.parse::<f64>().unwrap_or(0.0) + sec.parse::<f64>().unwrap_or(0.0))
}

pub fn parse(text: &str, inst: &Track) -> Result<Vec<Section>, String> {
    let mut marks: Vec<(f64, String)> = Vec::new();
    for part in text.split(',') {
        let trimmed = part.trim();
        let split = trimmed
            .find(|c: char| !(c.is_ascii_digit() || c == ':' || c == '.'))
            .unwrap_or(trimmed.len());
        let time = parse_time(&trimmed[..split]).ok_or_else(|| format!("can't read section marker '{trimmed}': use 'm:ss name'"))?;
        let name = trimmed[split..].trim();
        marks.push((
            time,
            if name.is_empty() {
                format!("section {}", marks.len() + 1)
            } else {
                name.to_string()
            },
        ));
    }
    marks.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let song = inst.k.len() as f64 / FPS;
    let last = marks.last().map_or(0.0, |m| m.0);
    if last >= song {
        return Err(format!("section marker at {last:.1} s is past the end of the song ({song:.1} s)"));
    }
    let ends = marks.iter().skip(1).map(|m| m.0).chain(std::iter::once(song));
    Ok(annotate(
        inst,
        marks.iter().zip(ends).map(|((t, name), e)| (*t, e, name.clone())).collect(),
    ))
}

pub fn annotate(inst: &Track, sections: Vec<(f64, f64, String)>) -> Vec<Section> {
    let overall = db(mean32(&inst.k));
    sections
        .into_iter()
        .map(|(a, b, name)| {
            let (lo, hi) = (((a * FPS) as usize).min(inst.k.len()), ((b * FPS) as usize).min(inst.k.len()));
            let level = db(mean32(&inst.k[lo..hi.max(lo)]));
            Section(a, b, name, level - overall)
        })
        .collect()
}
