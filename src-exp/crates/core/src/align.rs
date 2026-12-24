use crate::dsp::{Audio, coarse_lag, envelope, fine_lag, shift, subtract};
use crate::features::{Track, bleed, track};

pub struct Aligned {
    pub audio: Audio,
    pub lag: isize,
    pub corr: f64,
}

pub fn align_to(target: &Audio, target_k: &[f32], x: &Audio, fine: bool) -> Result<Aligned, String> {
    let x_env = envelope(&track(x, false).k);
    let (mut lag, corr) = coarse_lag(&envelope(target_k), &x_env);
    if fine {
        lag = fine_lag(target, x, lag, &x_env)?;
    }
    Ok(Aligned {
        audio: shift(x, lag, target.len())?,
        lag,
        corr,
    })
}

pub struct Separated {
    pub vocal: Audio,
    pub track: Track,
    pub bleed_db: f64,
    pub bleed_bands: Vec<f64>,
    pub lag: isize,
    pub corr: f64,
}

pub fn separate(mix: &Audio, inst: &Audio, inst_track: &Track) -> Result<Separated, String> {
    let aligned = align_to(inst, &inst_track.k, mix, true)?;
    let (vocal, left, away) = subtract(&aligned.audio, inst);
    let vt = Track {
        left,
        away,
        ..track(&vocal, true)
    };
    let (bleed_db, bleed_bands) = bleed(&vt, inst_track);
    Ok(Separated {
        vocal,
        track: vt,
        bleed_db,
        bleed_bands,
        lag: aligned.lag,
        corr: aligned.corr,
    })
}
