//! Real singers over a real song, mixed in a known way: how far off does meek read the mix?
//! `./scripts/recordings.sh` fetches the recordings and runs this. Its limits are the table in tests/contracts/trust.txt.
//! The right answer is what meek reads in the voice alone, so this shows what the music and the files do to a reading.
//! A reading that is wrong for any voice is for core's own tests.

mod mixing;

use std::env::var;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;

use meek_core::compare::{Report, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Profile, Track, profile, track};
use meek_core::stats::{db, median};
use mixing::common::{mix, scale};
use mixing::{decode, limiter, load, ride, run, save, sends, strip};

/// Which of vocadito's recordings are sung over the song, how loud they are against it in dB, and what the voices are sent to:
/// a reverb by its decay, and maybe a delay. The two delays are a dotted eighth and an eighth of the song's tempo. No singer
/// is in two of the four.
/// How loud they are also keeps each mix 1 dB or more from where meek goes silent: 16 dB of reverb over the music left over
/// for its decay and its width, 12 for its tone and to say that there is no delay, and 6 for the reverb itself and for its
/// sides. Any closer, and a reading would be there on one computer and missing on another.
type Song = (&'static str, &'static [usize], f64, f64, Option<[f64; 3]>);
const SONGS: [Song; 4] = [
    ("low voices", &[8, 28, 23, 10, 18, 33, 19], -1.0, 1.6, Some([0.413, -12.0, -6.0])),
    ("middle voices", &[30, 27, 24, 22, 32, 11, 20, 14], -4.5, 2.4, None),
    ("high voices", &[40, 7, 25, 17, 38, 2], 1.0, 1.0, Some([0.275, -11.0, -6.0])),
    ("noisy recordings", &[35, 34, 29, 21, 4, 6], -1.5, 1.6, None),
];
const TEMPO: f64 = 108.95;

/// How ffmpeg writes a file: its ending, and what it needs to know.
type Format = (&'static str, &'static [&'static str]);
const WAV: Format = ("wav", &["-ar", "44100", "-c:a", "pcm_s24le"]);
const MP3: Format = ("mp3", &["-ar", "44100", "-c:a", "libmp3lame", "-b:a", "320k"]);

/// The columns of the table: whether the song was mastered loud, how its file is written, and how the off-vocal's is.
type Kind = (&'static str, bool, Format, Format);
const KINDS: [Kind; 4] = [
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

/// The singers one after another, each line as loud against the music it is sung to. A line starts on a half bar, at least
/// 1.2 s after the one before: reverb and delay are read in the rests, and the recordings by themselves hardly pause.
/// There are eight bars of music before the first singer and after the last, and four between two of them.
fn sing(clips: &[usize], loud: f64, music: &Audio, voices: &Path) -> Audio {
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
            let gain = 10f64.powf(loud / 20.0) * rms(&[&music.0[0][start..end], &music.0[1][start..end]]);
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
struct Release {
    full: Audio,
    off: Audio,
    voice: Audio,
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

/// As it was mixed, and mastered loud: 6 dB more into a limiter, which turns the voice down together with the music.
fn releases(&(_, clips, loud, decay, echo): &Song, music: &Audio, voices: &Path) -> [Release; 2] {
    let voice = sends(&sing(clips, loud, music, voices), decay, echo);
    let peak = mix(music, &voice).0.iter().flatten().fold(0f32, |most, v| most.max(v.abs()));
    let room = -0.5 - 20.0 * f64::from(peak).log10();
    let (music, voice) = (scale(music, room), scale(&voice, room));
    let (hot_music, hot_voice) = (scale(&music, 6.0), scale(&voice, 6.0));
    let hot = mix(&hot_music, &hot_voice);
    let (gain, off_gain) = (limiter(&hot, -1.0), limiter(&hot_music, -1.0));
    [
        release(mix(&music, &voice), &music, &voice),
        release(ride(&hot, &gain), &ride(&hot_music, &off_gain), &ride(&hot_voice, &gain)),
    ]
}

/* ---------- what meek makes of it ---------- */
/// The rows of the table: a reading's name in tests/contracts/ears.txt, how many digits it gets, and whether the four songs are
/// added up. If not, the worst of them counts.
const ROWS: [(&str, usize, bool); 17] = [
    ("music left over, dB", 1, false),
    ("lines missed or made up", 0, true),
    ("lines that end elsewhere", 0, true),
    ("level, dB", 1, false),
    ("swing, dB", 1, false),
    ("evenness, dB", 1, false),
    ("tone, dB", 1, false),
    ("presence, dB", 1, false),
    ("esses, dB", 1, false),
    ("width, dB", 1, false),
    ("reverb, dB", 1, false),
    ("decay, s", 2, false),
    ("reverb tone, dB", 1, false),
    ("reverb width, dB", 1, false),
    ("delay, ms", 0, false),
    ("its repeats, dB", 1, false),
    ("readings left out, of 48", 0, true),
];

/// One number of the table, and whether meek's advice would be wrong because of it.
#[derive(Clone, Copy)]
struct Off {
    by: f64,
    wrong: bool,
    song: &'static str,
}

/// How far off each reading is, in the order of `ROWS`, if meek says anything about it.
fn judge(rep: &Report) -> Vec<(f64, Status)> {
    let worst = |keys: &[&str]| {
        let rows = rep.dynamics.iter().chain(&rep.space).filter(|row| keys.contains(&row.key));
        let said = rows
            .filter(|row| row.status != Status::Unknown)
            .map(|row| (row.diff.abs(), row.status));
        said.max_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((0.0, Status::Unknown))
    };
    let fix = |wrong: bool| if wrong { Status::Fix } else { Status::Ok };
    // Swing goes by the line that is furthest off, because that is the one that meek would move.
    let line = rep.phrases.iter().map(|line| (line.orig - line.yours).abs()).fold(0.0, f64::max);
    let jumps = !rep.rides.is_empty() || rep.sections.iter().any(|part| part.status == Status::Fix);
    // A delay that is missed or made up is off by all of its time.
    let (time, repeats, close) = match (&rep.delay.orig, &rep.delay.yours) {
        (Some(a), Some(b)) => (
            (a.ms - b.ms).abs(),
            (a.level - b.level).abs().max((a.feedback - b.feedback).abs()),
            0.05 * a.ms,
        ),
        (Some(one), None) | (None, Some(one)) => (one.ms, 0.0, 0.0),
        (None, None) => (0.0, 0.0, 0.0),
    };
    // Its time and its repeats share a lamp, so one of them can be close enough while it is on.
    let delay = |by: f64, close: f64| match rep.delay.status {
        Status::Fix if by <= close => (by, Status::Ok),
        status => (by, status),
    };
    vec![
        worst(&["level"]),
        (line, fix(jumps)),
        worst(&["micro"]),
        rep.tone
            .fit
            .as_ref()
            .map_or((0.0, Status::Unknown), |fit| (fit.before, fix(!fit.bands.is_empty()))),
        worst(&["presence_p10"]),
        worst(&["sib_peak"]),
        worst(&["width"]),
        worst(&["tail_early"]),
        worst(&["tail_rt60"]),
        worst(&["tail_highs", "tail_lows"]),
        worst(&["tail_width"]),
        delay(time, close),
        delay(repeats, 3.0),
    ]
}

/// How many lines only one of the two has, and how many of the others end elsewhere. The same line starts within 0.3 s in both.
/// Its end is where the rest begins, and from there on meek reads the reverb.
fn astray(a: &[[usize; 3]], b: &[[usize; 3]]) -> [usize; 2] {
    let near = |x: usize, y: usize| x.abs_diff(y) < 30;
    let same = |line: &[usize; 3], other: &[[usize; 3]]| other.iter().copied().find(|o| near(line[0], o[0]));
    let alone = |one: &[[usize; 3]], other: &[[usize; 3]]| one.iter().filter(|line| same(line, other).is_none()).count();
    let ends = a.iter().filter(|line| same(line, b).is_some_and(|o| !near(line[2], o[2])));
    [alone(a, b) + alone(b, a), ends.count()]
}

/// What is really left of the music in the rests after the lines, against the music there.
fn left(got: &Audio, voice: &Audio, music: &Track, spans: &[[usize; 3]]) -> f64 {
    let rest = track(
        &Audio(std::array::from_fn(|c| {
            got.0[c].iter().zip(&voice.0[c]).map(|(a, b)| a - b).collect()
        })),
        false,
    );
    let loud = |t: &Track, end: usize| db(t.k[end + 10..end + 70].iter().map(|&v| f64::from(v)).sum());
    let ends = spans.iter().map(|span| span[2]).filter(|end| end + 70 < music.k.len());
    median(&ends.map(|end| loud(&rest, end) - loud(music, end)).collect::<Vec<_>>())
}

/// A release, and what meek reads in the voice alone: the right answer.
struct Answer<'a> {
    release: &'a Release,
    voice: Track,
    music: Track,
    lines: Vec<[usize; 3]>,
}

/// One column of one song, and a line about what meek left out of it.
fn read(song: &'static str, &(kind, _, full, off): &Kind, answer: &Answer, work: &Path) -> (Vec<Option<Off>>, String) {
    let place = work.join(format!("{song}, {kind}"));
    std::fs::create_dir_all(&place).expect("a folder for the files");
    let file = |name: &str, sound: &Audio, (ending, how): Format| {
        let path = place.join(format!("{name}.{ending}"));
        save(&path, sound, how);
        path.to_string_lossy().into_owned()
    };
    let full = file("full", &answer.release.full, full);
    let off = file("off", &answer.release.off, off);
    run(&place, &["reference", "song", "--full", &full, "--inst", &off]);
    let kept = place.join("songs/song");
    let stored = std::fs::read_to_string(kept.join("reference.json")).expect("reference.json");
    let stored: serde_json::Value = serde_json::from_str(&stored).expect("json");
    let orig: Profile = serde_json::from_value(stored["profile"].clone()).expect("profile");
    let got = load(&kept.join("voice.wav"));
    std::fs::remove_dir_all(&place).expect("the files are gone again");

    // An answer doesn't listen where meek does: its echo is the one that it finds by itself.
    let mut lines = orig.clone();
    lines.space.delay = f64::NAN;
    let truth = profile(&answer.voice, &answer.music, -120.0, None, Some(&lines)).expect("the voice alone");
    let rep = analyse(&orig, &truth, None, 0, 0.0, 1.0);
    let judged = judge(&rep);
    let is = |by: f64, wrong: bool| Off { by, wrong, song };
    let left = left(&got, &answer.release.voice, &answer.music, &orig.spans);
    // The delay has two rows, and is one reading.
    let silent = judged[..judged.len() - 1]
        .iter()
        .filter(|(_, status)| *status == Status::Unknown)
        .count();
    let mut cells = vec![Some(is(left, false))];
    cells.extend(astray(&orig.spans, &answer.lines).map(|lines| Some(is(lines as f64, false))));
    let said = |&(by, status): &(f64, Status)| (status != Status::Unknown).then(|| is(by, status == Status::Fix));
    cells.extend(judged.iter().map(said));
    cells.push(Some(is(silent as f64, false)));

    let hidden = rep.space.iter().filter(|row| row.status == Status::Unknown && row.diff.is_finite());
    let hidden: Vec<String> = hidden
        .map(|row| format!("{} {:.1} for {:.1}", row.key, row.orig, row.yours))
        .collect();
    let note = format!(
        "{:36} {:5.1} dB by its own count, {left:5.1} dB really. The reverb is {:4.1} dB over that, and its sides {:5.1}. {}",
        format!("{song}, {kind}:"),
        orig.bleed,
        orig.space.tail_early - orig.space.tail_floor,
        orig.space.tail_early + orig.space.tail_width.min(0.0) - orig.space.tail_floor,
        hidden.join(", ")
    );
    (cells, note)
}

/// One song as every kind of file.
fn read_all(song: &Song, music: &Audio, voices: &Path, work: &Path) -> Vec<(Vec<Option<Off>>, String)> {
    let releases = releases(song, music, voices);
    let &(name, _, _, decay, echo) = song;
    let answers = releases.each_ref().map(|release| {
        let (voice, music) = (track(&release.voice, true), track(&release.off, false));
        let alone = profile(&voice, &music, -120.0, None, None).expect("the voice alone");
        // The files are held to what meek reads in the voice alone, so that has to be the mix.
        let heard = &alone.space;
        let found = match echo {
            Some([seconds, ..]) => (heard.delay - seconds).abs() < 0.015,
            None => heard.delay.is_nan() && (heard.tail_rt60 / decay - 1.0).abs() < 0.1,
        };
        assert!(
            found,
            "{name}: the voice alone reads as {heard:?}, and not as {decay} s of reverb and {echo:?}"
        );
        Answer {
            release,
            voice,
            music,
            lines: alone.spans,
        }
    });
    KINDS
        .iter()
        .map(|kind| read(name, kind, &answers[usize::from(kind.1)], work))
        .collect()
}

/* ---------- the table in trust.txt ---------- */
const PAGE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/contracts/trust.txt");

/// A row of the table in cells, without its name.
fn cells<'a>(page: &'a str, name: &str) -> Vec<&'a str> {
    let row = page.lines().find_map(|line| line.strip_prefix(&format!("| {name} | ")));
    let row = row.unwrap_or_else(|| panic!("trust.txt has no row \"{name}\""));
    let cells: Vec<&str> = row.trim_end_matches(" |").split(" | ").collect();
    let all = KINDS.len() + 1;
    assert_eq!(
        cells.len(),
        all,
        "trust.txt, \"{name}\": a number for each kind of file, and the room"
    );
    cells
}

/// The numbers of a row, where a dash is none, and the room at its end.
fn numbers(page: &str, name: &str) -> (Vec<Option<f64>>, f64) {
    let number = |cell: &str| {
        let cell = cell.trim_matches('*');
        let read = cell.parse().ok().filter(|by: &f64| by.is_finite());
        (cell != "-").then(|| read.unwrap_or_else(|| panic!("trust.txt, \"{name}\": {cell} is no number")))
    };
    let mut row: Vec<Option<f64>> = cells(page, name).into_iter().map(number).collect();
    let room = row.pop().flatten().expect("the room at the end of a row");
    (row, room)
}

/// The page with new numbers in the table. Bold is what meek itself would call a difference.
fn with(page: &str, now: &[Vec<Option<Off>>]) -> String {
    let mut page = page.to_string();
    for ((name, digits, _), now) in ROWS.iter().zip(now) {
        let old = cells(&page, name).join(" | ");
        let new = now.iter().map(|off| match off {
            Some(off) if off.wrong => format!("**{:.digits$}**", off.by),
            Some(off) => format!("{:.digits$}", off.by),
            None => "-".into(),
        });
        let room = cells(&page, name)[KINDS.len()].to_string();
        let new = new.chain([room]).collect::<Vec<_>>().join(" | ");
        page = page.replace(&format!("| {name} | {old} |"), &format!("| {name} | {new} |"));
    }
    page
}

/// Whether a number breaks the table: it is worse than the most it may be, or only one of the two is a dash.
fn breaks(now: Option<f64>, most: Option<f64>) -> bool {
    match (now, most) {
        (Some(now), Some(most)) => now.is_nan() || now > most + 1e-6,
        _ => now.is_some() != most.is_some(),
    }
}

/// Prints the new numbers beside the most that each may be, and in words what changed. Gives back what breaks the table.
fn show(page: &str, now: &[Vec<Option<Off>>]) -> Vec<String> {
    let (mut worse, mut new, mut better) = (Vec::new(), Vec::new(), Vec::new());
    println!("\nHow far off at worst, and in brackets the most that tests/contracts/trust.txt allows:\n");
    println!("{:26}{}", "", KINDS.map(|kind| format!("{:>18}", kind.0)).concat());
    for ((name, digits, _), now) in ROWS.iter().zip(now) {
        let said = |x: Option<f64>| x.map_or("-".into(), |x| format!("{x:.digits$}"));
        let (was, room) = numbers(page, name);
        let mut line = format!("{name:26}");
        for ((off, was), kind) in now.iter().zip(was).zip(&KINDS) {
            let (by, most) = (off.map(|off| off.by), was.map(|was| was + room));
            let bad = breaks(by, most);
            line += &format!("{:>18}", format!("{}{} ({})", if bad { "! " } else { "" }, said(by), said(most)));
            let here = format!("{name} from {}: {}", kind.0, said(by));
            match (off, was) {
                (None, Some(_)) => worse.push(format!("{here}. meek says nothing now, and it was {}.", said(was))),
                (Some(off), None) => new.push(format!("{here}. The worst are the {}.", off.song)),
                (Some(off), _) if bad => worse.push(format!("{here}, and {} is the most. The worst are the {}.", said(most), off.song)),
                (Some(off), Some(was)) if off.by < was - room => better.push(format!("{here}, and it was {}.", said(Some(was)))),
                _ => {}
            }
        }
        println!("{line}");
    }
    let print = |title: &str, list: &[String]| {
        if !list.is_empty() {
            println!("\n{title}\n{}", list.join("\n"));
        }
    };
    print("Worse than tests/contracts/trust.txt allows:", &worse);
    print(
        "meek reads this now, and the table has a dash. `./scripts/recordings.sh set` gives it a limit, but the room of its row was \
         only measured on other files:",
        &new,
    );
    print(
        "Better than the table says. `./scripts/recordings.sh set` holds meek to it:",
        &better,
    );
    [worse, new].concat()
}

#[test]
#[ignore = "needs the recordings: ./scripts/recordings.sh fetches them and runs this"]
fn real_recordings_read_no_worse_than_trust_md_says() {
    let folder = |name: &str| {
        let set =
            var(name).unwrap_or_else(|_| panic!("{name} isn't set. ./scripts/recordings.sh sets it, once it has fetched the recordings"));
        PathBuf::from(set)
    };
    let (recordings, work) = (folder("MEEK_RECORDINGS"), folder("MEEK_WORK"));
    let there = |name: &str| {
        let file = recordings.join(name);
        assert!(
            file.exists(),
            "{name} is missing in {}. ./scripts/recordings.sh fetches it",
            recordings.display()
        );
        file
    };
    let (music, voices) = (load(&there("parade.mp3")), there("vocadito.zip"));
    let read: Vec<_> = thread::scope(|scope| {
        let songs = SONGS.each_ref().map(|song| scope.spawn(|| read_all(song, &music, &voices, &work)));
        songs
            .map(|one| one.join().unwrap_or_else(|why| std::panic::resume_unwind(why)))
            .into()
    });

    println!("\nThe music left over, and the readings meek leaves out: what it would have said, for the right answer.\n");
    read.iter().flatten().for_each(|(_, note)| println!("{note}"));
    let cell = |row: usize, kind: usize| {
        let (_, digits, add) = ROWS[row];
        let songs = || read.iter().filter_map(|song| song[kind].0[row]);
        let worst = songs().max_by(|a, b| a.by.total_cmp(&b.by))?;
        let by = if add { songs().map(|off| off.by).sum() } else { worst.by };
        // As the table has it, so that a number is never worse than itself.
        let by = (by * 10f64.powi(digits as i32)).round() / 10f64.powi(digits as i32);
        let wrong = songs().any(|off| off.wrong);
        Some(Off { by, wrong, ..worst })
    };
    let now: Vec<Vec<_>> = (0..ROWS.len())
        .map(|row| (0..KINDS.len()).map(|kind| cell(row, kind)).collect())
        .collect();

    let page = std::fs::read_to_string(PAGE).expect("trust.txt");
    let broken = show(&page, &now);
    if var("MEEK_SET").is_ok() {
        std::fs::write(PAGE, with(&page, &now)).expect("trust.txt");
        println!("\nThe new numbers are in tests/contracts/trust.txt now. `git diff` shows what changed.");
        return;
    }
    assert!(
        broken.is_empty(),
        "meek no longer reads real recordings as tests/contracts/trust.txt says, see above.\n\
         If that is meant, `./scripts/recordings.sh set` makes the new numbers the limits."
    );
}

#[test]
fn the_table_in_trust_md_is_whole_and_holds_meek_to_its_numbers() {
    let page = std::fs::read_to_string(PAGE).expect("trust.txt");
    let columns = KINDS.map(|kind| kind.0).join(" | ");
    assert!(page.contains(&format!(" | {columns} | ")), "the kinds of files are {columns}");
    let off = |by: f64| Off { by, wrong: true, song: "" };
    let today: Vec<Vec<_>> = ROWS
        .map(|(name, ..)| numbers(&page, name).0.into_iter().map(|by| by.map(off)).collect())
        .into();
    assert!(show(&page, &today).is_empty());
    for (row, (name, ..)) in ROWS.iter().enumerate() {
        let room = numbers(&page, name).1;
        for (kind, (file, ..)) in KINDS.iter().enumerate() {
            // A little too much, no number at all, and one that went silent. Or one where the table has a dash.
            let bad = match today[row][kind] {
                Some(Off { by, .. }) => vec![Some(off(by + room + 0.01)), Some(off(f64::NAN)), None],
                None => vec![Some(off(0.0))],
            };
            for bad in bad {
                let mut now = today.clone();
                now[row][kind] = bad;
                let said = show(&page, &now);
                assert!(said.len() == 1 && said[0].starts_with(&format!("{name} from {file}")), "{said:?}");
            }
        }
    }

    let mut now = [Some(off(1.26)); KINDS.len()];
    now[0] = None;
    let new = with(&page, &vec![now.to_vec(); ROWS.len()]);
    assert!(new.contains("| level, dB | - | **1.3** | "), "{new}");
    assert_eq!(numbers(&new, "level, dB").0[0], None);
}
