use clap::Args;
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::ExitCode,
};

const LIMIT: f64 = 1e-5;
const RATE: usize = 48000;

#[derive(Args)]
pub struct Options {
    #[arg(long)]
    mix: PathBuf,
    /// Include the vocal's room and echo returns
    #[arg(long)]
    vocal: PathBuf,
    #[arg(long)]
    backing: PathBuf,
}

// Parse the narrow REAPER print format. Skip metadata without allocating by chunk size.
fn open(path: &Path) -> Option<(File, usize)> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let mut header = [0; 12];
    f.read_exact(&mut header).ok()?;
    if &header[..4] != b"RIFF" || &header[8..] != b"WAVE" || u32::from_le_bytes(header[4..8].try_into().ok()?) as u64 + 8 != len {
        return None;
    }
    let mut fmt = false;
    let mut data = None;
    while f.stream_position().ok()? < len {
        let mut h = [0; 8];
        f.read_exact(&mut h).ok()?;
        let size = u32::from_le_bytes(h[4..].try_into().ok()?) as u64;
        let start = f.stream_position().ok()?;
        let end = start + size + size % 2;
        if end > len {
            return None;
        }
        match &h[..4] {
            b"fmt " => {
                if fmt || size < 16 {
                    return None;
                }
                let mut format = [0; 16];
                f.read_exact(&mut format).ok()?;
                if format != [3, 0, 2, 0, 128, 187, 0, 0, 0, 220, 5, 0, 8, 0, 32, 0] {
                    return None;
                }
                fmt = true;
            }
            b"data" => {
                if data.is_some() || size == 0 || size % 8 != 0 {
                    return None;
                }
                data = Some((start, (size / 8) as usize));
            }
            _ => (),
        }
        f.seek(SeekFrom::Start(end)).ok()?;
    }
    let (offset, frames) = data?;
    f.seek(SeekFrom::Start(offset)).ok()?;
    fmt.then_some((f, frames))
}

#[derive(Default)]
struct Signal {
    peak: f64,
    energy: f64,
    onset: Option<usize>,
}
impl Signal {
    fn add(&mut self, x: f64, frame: usize) {
        self.energy += x * x;
        self.peak = self.peak.max(x.abs());
        if x.abs() > LIMIT {
            self.onset.get_or_insert(frame);
        }
    }
    fn report(&self, frames: usize) -> Value {
        json!({"peak":self.peak,"rms":(self.energy/(2*frames) as f64).sqrt(),"onset_frame":self.onset})
    }
}

fn check(o: Options) -> Result<Value, &'static str> {
    let (mix, frames) = open(&o.mix).ok_or("invalid_mix")?;
    let (vocal, v) = open(&o.vocal).ok_or("invalid_vocal")?;
    let (backing, b) = open(&o.backing).ok_or("invalid_backing")?;
    if v != frames || b != frames {
        return Err("different_lengths");
    }
    let mut files = [mix, vocal, backing];
    let mut blocks = [(); 3].map(|_| vec![0u8; 32768]);
    let mut signals = [(); 4].map(|_| Signal::default());
    let mut residual = Signal::default();
    let mut tail = 0.0_f64;
    for start in (0..frames).step_by(4096) {
        let n = (frames - start).min(4096);
        for (file, block) in files.iter_mut().zip(&mut blocks) {
            file.read_exact(&mut block[..8 * n]).map_err(|_| "short_read")?;
        }
        for i in 0..2 * n {
            let [m, v, b] = blocks
                .each_ref()
                .map(|block| f32::from_le_bytes(block[4 * i..4 * i + 4].try_into().unwrap()) as f64);
            let frame = start + i / 2;
            for (s, x) in signals.iter_mut().zip([m, v, b, v + b]) {
                if !x.is_finite() {
                    return Err("non_finite");
                }
                s.add(x, frame);
            }
            let err = m - (v + b);
            residual.add(err, frame);
            if frame >= frames.saturating_sub(RATE) {
                tail = tail.max(err.abs())
            }
        }
    }
    let mut failures = Vec::new();
    if signals[..3].iter().any(|s| s.onset.is_none()) {
        failures.push("silent_print")
    }
    if signals[..3].iter().any(|s| s.peak >= 1.) {
        failures.push("no_sample_headroom")
    }
    if residual.peak > LIMIT {
        failures.push("sum_mismatch")
    }
    let [mix, vocal, backing, sum] = signals;
    Ok(
        json!({"passed":failures.is_empty(),"failures":failures,"sample_rate":RATE,"frames":frames,"peak_tolerance":LIMIT,
"mix":mix.report(frames),"vocal":vocal.report(frames),"backing":backing.report(frames),"sum":sum.report(frames),
"rms_delta":((mix.energy/(2*frames) as f64).sqrt()-(sum.energy/(2*frames) as f64).sqrt()),
"onset_delta_frames":mix.onset.zip(sum.onset).map(|(a,b)|a as i64-b as i64),
"peak_error":residual.peak,"first_error_frame":residual.onset,"tail_peak_error":tail}),
    )
}

pub fn run(o: Options) -> ExitCode {
    let report = check(o).unwrap_or_else(|reason| json!({"passed":false,"failures":[reason]}));
    println!("{report}");
    if report["passed"] == true {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
