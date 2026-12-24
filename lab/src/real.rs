//! Real singers over a real song, as the test on the branch real-recording mixes them. A copy, for trials only.
use std::path::Path;
use std::process::{Command, Stdio};

use crate::common::{compress, delay, eq, mix, reverb, scale};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::stats::{db, percentile};

pub fn ffmpeg(args: &[&str], input: Option<Vec<u8>>) -> Vec<u8> {
    use std::io::Write;
    let mut child = Command::new("ffmpeg")
        .args(["-v", "error"])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("ffmpeg");
    let mut stdin = child.stdin.take().expect("stdin");
    std::thread::spawn(move || stdin.write_all(&input.unwrap_or_default()));
    let out = child.wait_with_output().expect("ffmpeg output");
    assert!(out.status.success(), "ffmpeg {args:?} failed");
    out.stdout
}

pub fn load(path: &Path) -> Audio {
    decode(&path.to_string_lossy(), None)
}

/// A file, or `-` for one that is handed over.
pub fn decode(from: &str, input: Option<Vec<u8>>) -> Audio {
    let raw = ffmpeg(&["-i", from, "-ac", "2", "-ar", "48000", "-f", "f32le", "-"], input);
    let channel = |c: usize| {
        raw.chunks_exact(8)
            .map(|f| f32::from_le_bytes([f[4 * c], f[4 * c + 1], f[4 * c + 2], f[4 * c + 3]]))
            .collect()
    };
    Audio([channel(0), channel(1)])
}

/// `how` is what ffmpeg needs to know about the file: its codec, and its sample rate if that isn't 48 kHz.
pub fn save(path: &Path, x: &Audio, how: &[&str]) {
    let bytes = x.0[0]
        .iter()
        .zip(&x.0[1])
        .flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()])
        .flatten()
        .collect();
    let path = path.to_string_lossy();
    let from = ["-y", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "-"];
    ffmpeg(&[&from, how, &[&*path]].concat(), Some(bytes));
}

/// What a limiter turns the sound down by so that it stays under the ceiling, for every millisecond.
pub fn limiter(x: &Audio, ceiling_db: f64) -> Vec<f64> {
    let blk = SR / 1000;
    let n = x.len() / blk + 1;
    let peak: Vec<f64> = (0..n)
        .map(|j| {
            (j * blk..((j + 1) * blk).min(x.len()))
                .map(|s| f64::from(x.0[0][s].abs().max(x.0[1][s].abs())))
                .fold(0.0, f64::max)
        })
        .collect();
    let ahead: Vec<f64> = (0..n).map(|j| (0..5).map(|k| peak[(j + k) % n]).fold(0.0, f64::max)).collect();
    let kr = (-1.0f64 / 50.0).exp();
    let mut g = 1.0;
    ahead
        .iter()
        .map(|&p| {
            let t = (10f64.powf(ceiling_db / 20.0) / p.max(1e-9)).min(1.0);
            g = if t < g { t } else { kr * g + (1.0 - kr) * t };
            g
        })
        .collect()
}

/// The sound with a gain for every millisecond.
pub fn ride(x: &Audio, gains: &[f64]) -> Audio {
    let blk = SR / 1000;
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, v)| v * gains[s / blk] as f32).collect()),
    )
}

pub fn limit(x: &Audio, ceiling_db: f64) -> Audio {
    ride(x, &limiter(x, ceiling_db))
}

/// EQ, then a 4:1 compressor.
pub fn strip(v: &Audio) -> Audio {
    let level = db(percentile(
        &v.0[0].iter().map(|&s| f64::from(s) * f64::from(s)).collect::<Vec<_>>(),
        99.5,
    ));
    let bands = [
        Band {
            kind: Kind::Bell,
            freq: 400.0,
            gain: -3.0,
            bw: 1.0,
        },
        Band {
            kind: Kind::Bell,
            freq: 3150.0,
            gain: 4.0,
            bw: 1.0,
        },
        Band {
            kind: Kind::HighShelf,
            freq: 8000.0,
            gain: 3.0,
            bw: 1.0,
        },
    ];
    compress(&eq(v, &bands), level - 12.0, 4.0)
}

/// A reverb at -12 dB with its highs 4 dB down, and beside it maybe a delay: its time in seconds, its first repeat in dB,
/// and what each one after that loses.
pub fn sends(dry: &Audio, decay: f64, echo: Option<[f64; 3]>) -> Audio {
    let wet = reverb(dry, decay, -12.0, 1, -4.0);
    let Some([seconds, level, feedback]) = echo else {
        return wet;
    };
    let delayed = delay(dry, seconds, level, feedback);
    let echoes = Audio(std::array::from_fn(|c| {
        delayed.0[c].iter().zip(&dry.0[c]).map(|(a, b)| a - b).collect()
    }));
    mix(&wet, &echoes)
}

/// Which of vocadito's recordings are sung over the song, and what the voices are sent to: a reverb by its decay, and maybe
/// a delay. The two delays are a dotted eighth and an eighth of the song's tempo. No singer is in two of the four.
pub type Song = (&'static str, &'static [usize], f64, Option<[f64; 3]>);
pub const SONGS: [Song; 4] = [
    ("low voices", &[8, 28, 23, 10, 18, 33, 19], 1.6, Some([0.413, -16.0, -6.0])),
    ("middle voices", &[30, 27, 24, 22, 32, 11, 20, 14], 2.4, None),
    ("high voices", &[40, 7, 25, 17, 38, 2], 1.0, Some([0.275, -14.0, -6.0])),
    ("noisy recordings", &[35, 34, 29, 21, 4, 6], 1.6, None),
];
const TEMPO: f64 = 108.95;

/// How ffmpeg writes a file: its ending, and what it needs to know.
pub type Format = (&'static str, &'static [&'static str]);
const WAV: Format = ("wav", &["-ar", "44100", "-c:a", "pcm_s24le"]);
const MP3: Format = ("mp3", &["-ar", "44100", "-c:a", "libmp3lame", "-b:a", "320k"]);

/// The columns of the table: whether the song was mastered loud, how its file is written, and how the off-vocal's is.
pub type FileKind = (&'static str, bool, Format, Format);
pub const KINDS: [FileKind; 4] = [
    ("lossless", false, WAV, WAV),
    ("lossless, loud", true, WAV, WAV),
    ("mp3 and lossless", true, MP3, WAV),
    ("two mp3s", true, MP3, MP3),
];

/* ---------- the mix ---------- */
fn at(seconds: f64) -> usize {
    (seconds * SR as f64) as usize
}

fn rms(sides: &[&[f32]]) -> f64 {
    let all = sides.iter().copied().flatten();
    (all.map(|v| f64::from(*v).powi(2)).sum::<f64>() / (sides.len() * sides[0].len()) as f64).sqrt()
}

/// A line of a recording: its sound with half the pause before it and after it, and where in that the singing is.
struct Line {
    sound: Vec<f32>,
    from: usize,
    to: usize,
}

/// One recording after the EQ and the compressor, cut wherever its singer pauses for 0.3 s or longer. vocadito has the
/// start and the length of each note, written down by hand. All of its singing together has an RMS of 1.
fn lines(voices: &Path, clip: usize) -> Vec<Line> {
    let file = |name: String| {
        let out = Command::new("unzip").arg("-p").arg(voices).arg(&name).output().expect("unzip");
        assert!(out.status.success(), "no {name} in {}", voices.display());
        out.stdout
    };
    let recording = strip(&decode("-", Some(file(format!("Audio/vocadito_{clip}.wav")))));
    let sound = &recording.0[0];
    let mut sung: Vec<[usize; 2]> = Vec::new();
    for note in String::from_utf8_lossy(&file(format!("Annotations/Notes/vocadito_{clip}_notesA1.csv"))).lines() {
        let values: Vec<f64> = note.split(',').map(|v| v.trim().parse().expect("a number")).collect();
        let (start, end) = (at(values[0]), at(values[0] + values[2]).min(sound.len()));
        match sung.last_mut() {
            Some(line) if start < line[1] + at(0.3) || line[1] < line[0] + at(1.5) => line[1] = end,
            _ => sung.push([start, end]),
        }
    }
    let mut cuts = vec![sung[0][0].saturating_sub(at(0.3))];
    cuts.extend(sung.windows(2).map(|w| w[0][1].midpoint(w[1][0])));
    cuts.push((sung[sung.len() - 1][1] + at(0.3)).min(sound.len()));
    let singing: Vec<f32> = sung.iter().flat_map(|&[a, b]| sound[a..b].iter().copied()).collect();
    let loud = rms(&[&singing]) as f32;
    let fade = |i: usize, n: usize| ((i + 1).min(n - i) as f32 / at(0.01) as f32).min(1.0);
    sung.iter()
        .zip(cuts.windows(2))
        .map(|(&[from, to], cut)| Line {
            sound: (cut[0]..cut[1])
                .map(|s| sound[s] / loud * fade(s - cut[0], cut[1] - cut[0]))
                .collect(),
            from: from - cut[0],
            to: to - cut[0],
        })
        .collect()
}

/// The singers one after another, each line 4.5 dB under the music it is sung to. A line starts on a half bar, at least
/// 1.2 s after the one before: reverb and delay are read in the rests, and the recordings by themselves hardly pause.
/// There are eight bars of music before the first singer and after the last, and four between two of them.
fn sing(clips: &[usize], music: &Audio, voices: &Path) -> Audio {
    let half_bar = 120.0 / TEMPO * SR as f64;
    let mut voice = vec![0f32; music.len()];
    let mut free = 16.0 * half_bar;
    for &clip in clips {
        for line in lines(voices, clip) {
            let start = ((free / half_bar).ceil() * half_bar) as usize;
            let end = start + line.to - line.from;
            assert!(
                end as f64 + 16.0 * half_bar < music.len() as f64,
                "the song is too short for clip {clip}"
            );
            let gain = 10f64.powf(-4.5 / 20.0) * rms(&[&music.0[0][start..end], &music.0[1][start..end]]);
            for (v, s) in voice[start - line.from..].iter_mut().zip(&line.sound) {
                *v += s * gain as f32;
            }
            free = (end + at(1.2)) as f64;
        }
        free += 8.0 * half_bar;
    }
    Audio([voice.clone(), voice])
}

/// A song as it is sold, its off-vocal, and the voice that is really in it.
pub struct Release {
    pub full: Audio,
    pub off: Audio,
    pub voice: Audio,
}

/// The off-vocal starts a little later than the song, as real files do. From the same start, two encoders would make the
/// same mistakes in the rests, and those would cancel out. The voice is cut to match, because meek goes by the off-vocal.
fn release(full: Audio, off: &Audio, voice: &Audio) -> Release {
    let later = |x: &Audio| Audio(x.0.clone().map(|ch| ch[at(0.25) + 131..].to_vec()));
    Release {
        full,
        off: later(off),
        voice: later(voice),
    }
}

/// ffmpeg's own limiter at -1 dB. What comes in together gets the same gain, so the voice can go in beside the mix.
pub fn smooth(parts: &[&Audio], release: f64) -> Vec<Audio> {
    let c = 2 * parts.len();
    let bytes: Vec<u8> = (0..parts[0].len())
        .flat_map(|s| parts.iter().flat_map(move |p| [p.0[0][s], p.0[1][s]]))
        .flat_map(f32::to_le_bytes)
        .collect();
    let ac = c.to_string();
    let how = format!("alimiter=limit=0.891251:attack=5:release={release}:level=0:latency=1");
    let raw = ffmpeg(&["-f", "f32le", "-ar", "48000", "-ac", &ac, "-i", "-", "-af", &how, "-f", "f32le", "-"], Some(bytes));
    let all: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    assert_eq!(all.len(), c * parts[0].len(), "the limiter gives back another length");
    (0..parts.len()).map(|p| Audio(std::array::from_fn(|k| all.iter().skip(2 * p + k).step_by(c).copied().collect()))).collect()
}

/// Whether the limiter's gain goes in steps of a millisecond, as in the older trials.
pub fn steps() -> bool {
    std::env::var("LIMITER").is_ok_and(|l| l == "steps")
}

/// As it was mixed, and mastered loud: 6 dB more into a limiter, which turns the voice down together with the music.
pub fn releases(&(_, clips, decay, echo): &Song, music: &Audio, voices: &Path) -> [Release; 2] {
    let voice = sends(&sing(clips, music, voices), decay, echo);
    let peak = mix(music, &voice).0.iter().flatten().fold(0f32, |most, v| most.max(v.abs()));
    let room = -0.5 - 20.0 * f64::from(peak).log10();
    let (music, voice) = (scale(music, room), scale(&voice, room));
    let (hot_music, hot_voice) = (scale(&music, 6.0), scale(&voice, 6.0));
    let hot = mix(&hot_music, &hot_voice);
    if !steps() {
        // The voice counts in the limiter too if it is louder than the mix, which it hardly ever is.
        let (both, off) = (smooth(&[&hot, &hot_voice], 50.0), smooth(&[&hot_music], 50.0));
        return [release(mix(&music, &voice), &music, &voice), release(both[0].clone(), &off[0], &both[1])];
    }
    let (gain, off_gain) = (limiter(&hot, -1.0), limiter(&hot_music, -1.0));
    [
        release(mix(&music, &voice), &music, &voice),
        release(ride(&hot, &gain), &ride(&hot_music, &off_gain), &ride(&hot_voice, &gain)),
    ]
}

