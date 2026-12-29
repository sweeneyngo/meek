#[path = "../../core/tests/common/mod.rs"]
mod common;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Barrier;
use std::time::{Duration, Instant};

use common::{Rng, SONG, compress, delay, eq, mix, reverb, scale, shaped_noise, synth_song, synth_song_moved};
use meek_core::chain::Chain;
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::mixer::{Rig, Settings};
use serde_json::{Value, json};

fn wav(path: &Path, x: &Audio) {
    let n = x.len() as u32;
    let mut b = Vec::with_capacity(44 + 8 * n as usize);
    let data = 8 * n;
    b.extend(b"RIFF");
    b.extend((36 + data).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(3u16.to_le_bytes());
    b.extend(2u16.to_le_bytes());
    b.extend((SR as u32).to_le_bytes());
    b.extend((SR as u32 * 8).to_le_bytes());
    b.extend(8u16.to_le_bytes());
    b.extend(32u16.to_le_bytes());
    b.extend(b"data");
    b.extend(data.to_le_bytes());
    for (l, r) in x.0[0].iter().zip(&x.0[1]) {
        b.extend(l.to_le_bytes());
        b.extend(r.to_le_bytes());
    }
    std::fs::write(path, b).expect("write wav");
}

struct Server {
    child: Child,
    port: u16,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A test's own folder, removed with everything in it when the test ends.
struct Scratch(PathBuf);

impl std::ops::Deref for Scratch {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Reply {
    status: u16,
    head: String,
    body: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).expect("json body")
    }
}

impl Server {
    fn start(home: &Path) -> Server {
        // It picks its own port. One picked here could be another test's by the time it starts.
        let mut child = Command::new(env!("CARGO_BIN_EXE_meek"))
            .args(["serve", "--port", "0"])
            .env("MEEK_HOME", home)
            .stdout(Stdio::piped())
            .spawn()
            .expect("start meek serve");
        let mut said = String::new();
        let mut out = BufReader::new(child.stdout.take().expect("its words"));
        out.read_line(&mut said).expect("where it is open");
        let port = said
            .split_once("http://127.0.0.1:")
            .and_then(|(_, rest)| rest.split_whitespace().next()?.parse().ok());
        Server {
            child,
            port: port.unwrap_or_else(|| panic!("meek serve didn't start: '{said}'")),
        }
    }

    fn send(&self, method: &str, path: &str, headers: &[&str], body: &[u8]) -> Reply {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).expect("connect");
        let host = format!("Host: 127.0.0.1:{}", self.port);
        let has_host = headers.iter().any(|h| h.starts_with("Host:"));
        let mut req = format!(
            "{method} {path} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n",
            body.len()
        );
        for h in headers.iter().copied().chain((!has_host).then_some(host.as_str())) {
            req.push_str(h);
            req.push_str("\r\n");
        }
        req.push_str("\r\n");
        s.write_all(req.as_bytes()).expect("write head");
        s.write_all(body).expect("write body");
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).expect("read reply");
        let split = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("header end");
        let head = String::from_utf8_lossy(&raw[..split]).into_owned();
        let status = head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("status");
        let mut body = raw[split + 4..].to_vec();
        if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
            body = dechunk(&body);
        }
        Reply { status, head, body }
    }

    fn get(&self, path: &str) -> Reply {
        self.send("GET", path, &[], b"")
    }

    fn put_file(&self, path: &str, file: &Path) -> Reply {
        self.send("PUT", path, &[], &std::fs::read(file).expect("read upload"))
    }

    fn post(&self, path: &str, json: &str) -> Reply {
        self.send("POST", path, &["Content-Type: application/json"], json.as_bytes())
    }
}

fn dechunk(mut b: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let line = b.windows(2).position(|w| w == b"\r\n").expect("chunk size");
        let size = usize::from_str_radix(String::from_utf8_lossy(&b[..line]).trim(), 16).expect("hex size");
        if size == 0 {
            return out;
        }
        out.extend(&b[line + 2..line + 2 + size]);
        b = &b[line + 4 + size..];
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!("meek-serve-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("scratch dir");
    Scratch(dir)
}

/// Asks the way a browser does: several connections at the same moment, each kept until an answer says to close it.
#[test]
fn requests_that_come_at_once_are_all_answered() {
    let dir = scratch("at-once");
    let server = Server::start(&dir.join("home"));
    // They share a line in the code, and tiny_http throws away without a word what it can't read.
    let head = server.get("/api/songs").head;
    assert!(head.contains("\r\nCache-Control: no-store\r\nConnection: close"), "{head}");
    let ask = || -> std::io::Result<Option<TcpStream>> {
        let mut open = TcpStream::connect(("127.0.0.1", server.port))?;
        open.set_read_timeout(Some(Duration::from_secs(2)))?;
        write!(open, "GET /api/songs HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", server.port)?;
        let mut head = [0; 1024];
        let got = open.read(&mut head)?;
        let head = String::from_utf8_lossy(&head[..got]);
        if !head.starts_with("HTTP/1.1 200 ") {
            return Err(std::io::Error::other(format!("an answer of '{head}'")));
        }
        Ok((!head.contains("\r\nConnection: close\r\n")).then_some(open))
    };
    // Every round asks one time more than there are idle threads from the round before.
    for at_once in 5..40 {
        let (start, end) = (Barrier::new(at_once), Barrier::new(at_once));
        std::thread::scope(|browser| {
            for _ in 0..at_once {
                browser.spawn(|| {
                    start.wait();
                    let kept = ask();
                    end.wait();
                    assert!(kept.is_ok(), "one of {at_once} at once got {:?}", kept.err());
                });
            }
        });
    }
}

#[test]
fn the_page_measures_an_original_and_checks_a_render() {
    let dir = scratch("flow");
    let (full, inst, yours) = (dir.join("full.wav"), dir.join("inst.wav"), dir.join("yours.wav"));
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    wav(&yours, &scale(&SONG.vocal, 3.0));
    let server = Server::start(&dir.join("home"));

    assert_eq!(server.get("/api/songs").json()["songs"], Value::Array(Vec::new()));
    let named = "/api/songs/Test%20song/files/full?ext=wav&name=..%2FNight%20Train%20(1).wav";
    assert_eq!(server.put_file(named, &full).status, 200);
    assert_eq!(server.put_file("/api/songs/Test%20song/files/inst?ext=wav", &inst).status, 200);
    let made = server.post("/api/songs/Test%20song/reference", r#"{"sections":"0:00 Verse, 0:20 Chorus"}"#);
    assert_eq!(made.status, 200, "{}", String::from_utf8_lossy(&made.body));
    let song = made.json();
    assert_eq!(song["report"], Value::Null);
    assert_eq!(song["sections"][1][2], "Chorus");
    assert!(song["phrases"].as_array().is_some_and(|p| p.len() >= 5));
    // Its own name is only shown, and never the name of a file. Of one that came without, nobody knows it.
    assert_eq!(
        song["files"],
        json!({ "original": "../Night Train (1).wav", "inst": null, "vocal": null })
    );
    assert!(dir.join("home/songs/Test song/files/full.1.wav").is_file());

    assert_eq!(server.put_file("/api/songs/Test%20song/files/yours?ext=wav", &yours).status, 200);
    let checked = server.post("/api/songs/Test%20song/check", r#"{"source":"vocal"}"#);
    assert_eq!(checked.status, 200, "{}", String::from_utf8_lossy(&checked.body));
    let level = &checked.json()["report"]["dynamics"][0];
    assert_eq!(level["advice"], "lower the vocal 3.0 dB");
    assert_eq!(level["status"], "fix");

    let listed = server.get("/api/songs").json();
    assert_eq!(listed["songs"][0]["name"], "Test song");
    assert!(listed["songs"][0]["fixes"].as_u64().is_some_and(|n| n >= 1));

    let part = server.send("GET", "/api/songs/Test%20song/audio/vocal", &["Range: bytes=0-99"], b"");
    assert_eq!(part.status, 206);
    assert_eq!(part.body.len(), 100);
    assert_eq!(&part.body[..4], b"RIFF");
    assert!(part.head.contains("Content-Range: bytes 0-99/"));
    assert!(part.head.contains("Content-Length: 100\r\n") || part.head.ends_with("Content-Length: 100"));
    assert_eq!(
        server.get("/api/songs/Test%20song/audio/original").body.len(),
        std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0) as usize
    );

    // Every check is kept, to set the next beside. One from a meek that kept none becomes the first.
    assert_eq!(checked.json()["takes"].as_array().map(Vec::len), Some(1));
    std::fs::remove_dir_all(dir.join("home/songs/Test song/takes")).expect("takes");
    wav(&yours, &SONG.vocal);
    assert_eq!(server.put_file("/api/songs/Test%20song/files/yours?ext=wav", &yours).status, 200);
    let again = server.post("/api/songs/Test%20song/check", r#"{"source":"vocal"}"#).json();
    let takes = again["takes"].as_array().expect("takes");
    let level = |take: &Value| (take["n"].clone(), take["report"]["dynamics"][0]["status"].clone());
    assert_eq!(
        takes.iter().map(level).collect::<Vec<_>>(),
        [(1.into(), "fix".into()), (2.into(), "ok".into())]
    );
    assert_eq!(takes[1]["report"], again["report"]);

    // Another singer gets one EQ to set. Rendered with it, the vocal is known by the check before, and nothing is asked again.
    let check = |sound: &Audio| {
        wav(&yours, sound);
        assert_eq!(server.put_file("/api/songs/Test%20song/files/yours?ext=wav", &yours).status, 200);
        let song = server.post("/api/songs/Test%20song/check", r#"{"source":"vocal"}"#).json();
        let fixes = server.get("/api/songs").json()["songs"][0]["fixes"].clone();
        (song["report"]["tone"]["fit"].clone(), fixes)
    };
    let shelf = |gain: f64| Band {
        kind: Kind::HighShelf,
        freq: 3000.0,
        gain,
        bw: 1.0,
    };
    let singer = eq(&SONG.vocal, &[shelf(-9.0)]);
    let (fit, fixes) = check(&singer);
    let asked: Vec<Band> = serde_json::from_value(fit["bands"].clone()).expect("bands");
    assert!(!asked.is_empty() && fit["has_eq"] == false && fixes == 1, "{fixes} to fix: {fit}");
    let (fit, fixes) = check(&eq(&singer, &asked));
    assert!(
        fit["bands"] == serde_json::json!([]) && fit["has_eq"] == true && fixes == 0,
        "{fixes} to fix: {fit}"
    );
    assert!(fit["left"]["db"].as_f64().is_some_and(|db| db < -2.0), "{fit}");
    // The song is made from the rig, so that has to know it too.
    let take = server.get("/api/songs/Test%20song").json()["check"]["time"].clone();
    let made = finished(&server, "Test%20song", &take, json!({ "anyway": true })).json();
    assert_eq!(made["chain"]["steps"][0]["set"]["bands"], json!([]), "{made}");
}

#[test]
fn the_page_gets_what_it_needs_to_change_your_vocal() {
    let dir = scratch("rack");
    let (full, inst) = (dir.join("full.wav"), dir.join("inst.wav"));
    let (vocal, whole) = (dir.join("vocal.wav"), dir.join("mix.wav"));
    let quiet = scale(&SONG.vocal, -5.0);
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    wav(&vocal, &quiet);
    wav(&whole, &mix(&SONG.inst, &quiet));
    let server = Server::start(&dir.join("home"));
    server.put_file("/api/songs/T/files/full?ext=wav", &full);
    server.put_file("/api/songs/T/files/inst?ext=wav", &inst);
    let measured = server.post("/api/songs/T/reference", "{}").json();
    assert_eq!(measured["audio"]["voice"]["available"], true);
    assert_eq!(measured["audio"]["vocal"]["available"], false);
    assert_eq!(measured["rig"], false);
    assert_eq!(server.get("/api/songs/T/rig").status, 404);

    for (source, file) in [("vocal", &vocal), ("mix", &whole)] {
        server.put_file("/api/songs/T/files/yours?ext=wav", file);
        let checked = server.post("/api/songs/T/check", &format!(r#"{{"source":"{source}"}}"#)).json();
        assert_eq!(checked["rig"], true, "{source}");
        assert_eq!(checked["audio"]["vocal"]["available"], true, "{source}");
        let rig = Rig::from_bytes(&server.get("/api/songs/T/rig").body).expect("rig");
        let untouched = rig.report(&Settings::default()).expect("report");
        let level = checked["report"]["level"].as_f64().expect("level");
        assert!((level + 5.0).abs() < 0.3, "{source}: {level}");
        assert!((untouched.level - level).abs() < 0.01, "{source}: {} {level}", untouched.level);
        assert!((rig.targets().expect("targets").level - 5.0).abs() < 0.3, "{source}");
        for which in ["vocal", "voice"] {
            let audio = server.get(&format!("/api/songs/T/audio/{which}"));
            assert_eq!((audio.status, &audio.body[..4]), (200, &b"RIFF"[..]), "{source} {which}");
        }
    }

    let again = server.post("/api/songs/T/reference", "{}").json();
    assert!(again["check"].is_null(), "a new original must not keep the old check");
    assert_eq!(again["rig"], false, "a new original must not keep the old check's rig");
    assert_eq!(again["audio"]["vocal"]["available"], false);
}

#[test]
fn a_file_that_is_not_sound_is_named_the_way_the_page_does() {
    let dir = scratch("not-sound");
    let server = Server::start(&dir.join("home"));
    let (inst, tone, _) = synth_song(40.0, 1);
    let (full, off, text) = (dir.join("full.wav"), dir.join("inst.wav"), dir.join("text.wav"));
    wav(&full, &mix(&inst, &tone));
    wav(&off, &inst);
    std::fs::write(&text, "not a sound file").expect("text file");
    // With the upload it is about, so that the page can say it where that file was dropped.
    let said = |reply: &Reply| (reply.status, error(reply), reply.json()["file"].clone());

    server.put_file("/api/songs/T/files/full?ext=wav", &full);
    server.put_file("/api/songs/T/files/inst?ext=wav", &text);
    let made = server.post("/api/songs/T/reference", "{}");
    assert_eq!(
        said(&made),
        (422, "The off-vocal can't be read. Is it a sound file?".to_string(), "inst".into())
    );

    server.put_file("/api/songs/T/files/inst?ext=wav", &off);
    assert_eq!(server.post("/api/songs/T/reference", "{}").status, 200);
    server.put_file("/api/songs/T/files/yours?ext=wav", &text);
    let checked = server.post("/api/songs/T/check", r#"{"source":"vocal"}"#);
    assert_eq!(
        said(&checked),
        (422, "Your render can't be read. Is it a sound file?".to_string(), "yours".into())
    );
}

#[test]
fn a_render_without_a_voice_in_it_is_refused() {
    let dir = scratch("silent");
    let (full, inst) = (dir.join("full.wav"), dir.join("inst.wav"));
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    let server = Server::start(&dir.join("home"));
    server.put_file("/api/songs/T/files/full?ext=wav", &full);
    server.put_file("/api/songs/T/files/inst?ext=wav", &inst);
    assert_eq!(server.post("/api/songs/T/reference", "{}").status, 200);
    let hiss = scale(&SONG.inst, -70.0);
    let renders = [
        ("silence", "vocal", scale(&SONG.vocal, -300.0)),
        ("hiss", "vocal", hiss.clone()),
        ("the off-vocal", "mix", mix(&SONG.inst, &hiss)),
    ];
    for (name, source, render) in renders {
        let file = dir.join("render.wav");
        wav(&file, &render);
        server.put_file("/api/songs/T/files/yours?ext=wav", &file);
        let checked = server.post("/api/songs/T/check", &format!(r#"{{"source":"{source}"}}"#));
        assert_eq!(checked.status, 422, "{name}: {}", String::from_utf8_lossy(&checked.body));
        let said = checked.json()["error"].as_str().unwrap_or_default().to_string();
        assert_eq!(
            said, "Your render has no voice where the original sings. Is it the right file?",
            "{name}"
        );
    }
}

#[test]
fn a_short_take_that_could_go_in_two_places_is_refused() {
    let dir = scratch("short");
    let (full, inst) = (dir.join("full.wav"), dir.join("inst.wav"));
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    let server = Server::start(&dir.join("home"));
    assert_eq!(measured(&server, "T", &[("full", &full), ("inst", &inst)]).status, 200);

    // One line cut out of the song. The other lines look much the same.
    let (from, to) = SONG.phrases[3];
    let range = ((from - 0.3) * SR as f64) as usize..((to + 0.3) * SR as f64) as usize;
    let file = dir.join("render.wav");
    wav(&file, &Audio(SONG.vocal.0.clone().map(|ch| ch[range.clone()].to_vec())));
    let refused = checked(&server, "T", &file, "vocal");
    assert_eq!(
        (refused.status, error(&refused).as_str()),
        (
            422,
            "Your render fits more than one part of the song, so meek can't tell where it belongs. Render it from the start of the song, with more lines if you have them."
        )
    );

    // What it says to do works: the same line, rendered from the start of the song.
    let mut late = SONG.vocal.clone();
    for ch in &mut late.0 {
        ch.truncate(range.end);
        ch[..range.start].fill(0.0);
    }
    wav(&file, &late);
    let placed = checked(&server, "T", &file, "vocal");
    assert_eq!(placed.status, 200, "{}", error(&placed));
    let lag = placed.json()["check"]["lag_ms"].as_f64().expect("lag");
    assert!(lag.abs() < 20.0, "{lag} ms");
}

/// The highest sample of a 32-bit float WAV.
fn peak(wav: &[u8]) -> f32 {
    let data = wav.windows(4).position(|w| w == b"data").expect("samples") + 8;
    let samples = wav[data..].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    samples.fold(0.0, |most, x| most.max(x.abs()))
}

#[test]
fn a_render_over_full_scale_is_played_as_it_is() {
    let dir = scratch("hot");
    let (full, inst, hot) = (dir.join("full.wav"), dir.join("inst.wav"), dir.join("hot.wav"));
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    let loud = scale(&SONG.vocal, 24.0);
    wav(&hot, &loud);
    let server = Server::start(&dir.join("home"));
    server.put_file("/api/songs/T/files/full?ext=wav", &full);
    server.put_file("/api/songs/T/files/inst?ext=wav", &inst);
    server.post("/api/songs/T/reference", "{}");
    server.put_file("/api/songs/T/files/yours?ext=wav", &hot);
    assert_eq!(server.post("/api/songs/T/check", r#"{"source":"vocal"}"#).status, 200);
    let most = loud.0[0].iter().fold(0.0f32, |most, x| most.max(x.abs()));
    let kept = peak(&server.get("/api/songs/T/audio/vocal").body);
    assert!(most > 1.2 && (kept / most - 1.0).abs() < 0.01, "{kept} {most}");
}

#[test]
fn the_server_refuses_other_sites_and_odd_names() {
    let dir = scratch("guard");
    let server = Server::start(&dir.join("home"));
    assert_eq!(server.send("GET", "/api/songs", &["Host: evil.example:80"], b"").status, 403);
    let forged = server.send("POST", "/api/songs/x/check", &["Origin: http://evil.example"], b"{}");
    assert_eq!(forged.status, 403);
    assert_eq!(server.get("/api/songs/..%2Fetc").status, 400);
    assert_eq!(server.get("/api/songs/.hidden").status, 404);
    assert_eq!(server.get("/api/songs/%2E%2E").status, 400);
    assert_eq!(server.get("/api/songs/a%00b").status, 400);
    assert_eq!(server.get("/api/songs/missing").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/secret?ext=wav", &[], b"x").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/full?ext=../../x", &[], b"x").status, 400);
    assert_eq!(server.send("PUT", "/api/songs/x/files/full?ext=a.b", &[], b"x").status, 400);
    assert_eq!(server.post("/api/songs/x/check", r#"{"source":"vocal"}"#).status, 400);
    assert_eq!(server.get("/").status, 200);
}

struct Takes {
    full: PathBuf,
    inst: PathBuf,
    vocal: PathBuf,
}

fn takes(dir: &Path) -> Takes {
    let t = Takes {
        full: dir.join("full.wav"),
        inst: dir.join("inst.wav"),
        vocal: dir.join("vocal.wav"),
    };
    wav(&t.full, &mix(&SONG.inst, &SONG.vocal));
    wav(&t.inst, &SONG.inst);
    wav(&t.vocal, &SONG.vocal);
    t
}

fn meek(home: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .env("MEEK_HOME", home)
        .args(args)
        .output()
        .expect("meek");
    let text = [out.stdout, out.stderr].concat();
    (out.status.success(), String::from_utf8_lossy(&text).into_owned())
}

fn measure(home: &Path, name: &str, t: &Takes) -> (bool, String) {
    let (full, inst) = (t.full.to_string_lossy(), t.inst.to_string_lossy());
    meek(home, &["reference", name, "--full", &full, "--inst", &inst])
}

fn check_vocal(home: &Path, name: &str, t: &Takes) -> (bool, String) {
    meek(home, &["check", name, "--vocal", &t.vocal.to_string_lossy()])
}

fn halve(path: &Path) {
    let bytes = std::fs::read(path).expect("file to cut");
    std::fs::write(path, &bytes[..bytes.len() / 2]).expect("cut file");
}

fn listed<'a>(songs: &'a Value, name: &str) -> &'a Value {
    let all = songs["songs"].as_array().expect("songs");
    all.iter()
        .find(|s| s["name"] == name)
        .unwrap_or_else(|| panic!("{name} isn't listed"))
}

fn error(reply: &Reply) -> String {
    reply.json()["error"].as_str().unwrap_or_default().to_string()
}

fn measured(server: &Server, name: &str, files: &[(&str, &Path)]) -> Reply {
    for (role, file) in files {
        assert_eq!(
            server.put_file(&format!("/api/songs/{name}/files/{role}?ext=wav"), file).status,
            200
        );
    }
    server.post(&format!("/api/songs/{name}/reference"), "{}")
}

fn checked(server: &Server, name: &str, file: &Path, source: &str) -> Reply {
    assert_eq!(server.put_file(&format!("/api/songs/{name}/files/yours?ext=wav"), file).status, 200);
    server.post(&format!("/api/songs/{name}/check"), &format!(r#"{{"source":"{source}"}}"#))
}

#[test]
fn damaged_songs_and_checks_say_what_to_drop_again_and_the_rest_go_on_working() {
    let dir = scratch("damaged");
    let (home, t) = (dir.join("home"), takes(&dir));
    for name in ["good", "song", "check", "oddcheck", "misshapen"] {
        assert!(measure(&home, name, &t).0);
    }
    for name in ["check", "oddcheck", "misshapen"] {
        assert!(check_vocal(&home, name, &t).0);
    }
    halve(&home.join("songs/song/reference.json"));
    halve(&home.join("songs/check/check.json"));
    halve(&home.join("songs/check/checks.jsonl"));
    // Numbers that don't fit together: the original's in one, only the last check's in the other.
    for file in ["misshapen/reference.json", "oddcheck/check.json"] {
        let path = home.join("songs").join(file);
        let mut stored: Value = serde_json::from_slice(&std::fs::read(&path).expect(file)).expect("json");
        stored["profile"]["tone"] = Value::Array(Vec::new());
        std::fs::write(&path, stored.to_string()).expect("edit");
    }

    let (ok, text) = check_vocal(&home, "good", &t);
    assert!(ok, "{text}");
    // A copy of the good one, as if music were left over under a reverb of its own.
    let thin = home.join("songs/thin");
    std::fs::create_dir_all(&thin).expect("thin");
    std::fs::copy(home.join("songs/good/tracks.bin"), thin.join("tracks.bin")).expect("tracks");
    let mut stored: Value = serde_json::from_slice(&std::fs::read(home.join("songs/good/reference.json")).expect("good")).expect("json");
    for (key, value) in [("bleed", -30.0), ("tail_early", -20.0), ("tail_floor", -30.0)] {
        stored["profile"][key] = value.into();
    }
    std::fs::write(thin.join("reference.json"), stored.to_string()).expect("edit");
    let (ok, text) = meek(&home, &["baseline"]);
    assert!(ok && text.contains("good") && text.contains("'song' is damaged"), "{text}");

    let server = Server::start(&home);
    let songs = server.get("/api/songs");
    assert_eq!(songs.status, 200, "{}", error(&songs));
    let songs = songs.json();
    assert_eq!(listed(&songs, "good")["damaged"], Value::Null);
    let open = |name: &str| server.get(&format!("/api/songs/{name}")).json()["unheard"]["full"].clone();
    assert_eq!(listed(&songs, "good")["unheard"], Value::Null);
    assert_eq!(open("good"), Value::Null);
    assert_eq!(listed(&songs, "thin")["unheard"]["short"], "reverb length unsure");
    assert!(open("thin").as_str().is_some_and(|said| said.contains("as WAV or FLAC")));
    // A Mac takes GOOD and good for one folder, so meek does too, wherever it runs.
    assert_eq!(server.get("/api/songs/GOOD").json()["name"], "good");
    let wrong = |said: &Value, what: &str, why: &str| said["what"] == what && said["why"].as_str().is_some_and(|w| w.contains(why));
    for (name, what, why) in [
        ("song", "song", "reference.json"),
        ("check", "check", "check.json"),
        ("oddcheck", "check", "'oddcheck' has a damaged last check"),
        ("misshapen", "song", "'misshapen' is damaged"),
    ] {
        assert!(
            wrong(&listed(&songs, name)["damaged"], what, why),
            "{name}: {}",
            listed(&songs, name)
        );
        let open = server.get(&format!("/api/songs/{name}"));
        assert_eq!(open.status, if name == "song" { 422 } else { 200 }, "{name}: {}", error(&open));
        assert!(wrong(&open.json()["damaged"], what, why), "{name}: {}", open.json()["damaged"]);
        assert_eq!(open.json()["report"], Value::Null, "{name}");
    }
    assert_eq!(server.get("/api/songs/check").json()["history"], Value::Array(Vec::new()));
    assert_eq!(server.get("/api/songs/good").json()["damaged"], Value::Null);

    // A new vocal can't be held against numbers that don't fit, and the answer still says what to add again.
    let reply = checked(&server, "misshapen", &t.vocal, "vocal");
    assert_eq!(
        (reply.status, &reply.json()["damaged"]["what"]),
        (422, &"song".into()),
        "{}",
        error(&reply)
    );

    // What each of them says to drop again puts it right.
    let fixed = checked(&server, "oddcheck", &t.vocal, "vocal");
    assert_eq!((fixed.status, &fixed.json()["damaged"]), (200, &Value::Null), "{}", error(&fixed));
    let fresh = checked(&server, "check", &t.vocal, "vocal");
    assert_eq!(fresh.status, 200, "{}", error(&fresh));
    assert_eq!(
        (&fresh.json()["damaged"], fresh.json()["history"].as_array().map(Vec::len)),
        (&Value::Null, Some(1))
    );
    let again = measured(&server, "song", &[("full", &t.full), ("inst", &t.inst)]);
    assert_eq!(again.status, 200, "{}", error(&again));
}

#[test]
fn a_song_measured_under_a_nested_name_stays_reachable() {
    let dir = scratch("nested");
    let (home, t) = (dir.join("home"), takes(&dir));
    assert!(measure(&home, "DC", &t).0);
    std::fs::create_dir_all(home.join("songs/AC")).expect("folder");
    std::fs::rename(home.join("songs/DC"), home.join("songs/AC/DC")).expect("move");
    let (ok, text) = check_vocal(&home, "AC/DC", &t);
    assert!(ok, "{text}");
    let (ok, text) = measure(&home, "AC/DC", &t);
    assert!(ok, "{text}");
}

#[test]
fn a_damaged_file_never_costs_the_uploads_it_was_measured_from() {
    let dir = scratch("unknown-use");
    let (home, t) = (dir.join("home"), takes(&dir));
    let junk = dir.join("junk.wav");
    std::fs::write(&junk, b"not audio at all").expect("junk");
    let server = Server::start(&home);
    let kept = || {
        std::fs::read_dir(home.join("songs/x/files"))
            .expect("files")
            .flatten()
            .map(|e| std::fs::read(e.path()).expect("upload"))
            .collect::<Vec<_>>()
    };
    let first = measured(&server, "x", &[("full", &t.full), ("inst", &t.inst), ("stem", &t.vocal)]);
    assert_eq!(first.status, 200, "{}", error(&first));
    let original = kept();
    halve(&home.join("songs/x/reference.json"));

    assert_eq!(server.put_file("/api/songs/x/files/full?ext=wav", &junk).status, 200);
    let now = kept();
    assert!(original.iter().all(|f| now.contains(f)), "an upload was removed");

    let again = measured(&server, "x", &[("full", &t.full), ("inst", &t.inst)]);
    assert_eq!(again.status, 200, "{}", error(&again));
    let text = std::fs::read_to_string(home.join("songs/x/reference.json")).expect("reference");
    assert_eq!(serde_json::from_str::<Value>(&text).expect("json")["meta"]["stem"], Value::Null);
    assert_eq!(kept().len(), 2, "old uploads pile up");
}

#[test]
fn a_cut_off_tracks_file_is_an_error_that_names_the_song() {
    let dir = scratch("tracks");
    let (home, t) = (dir.join("home"), takes(&dir));
    for name in ["hurt", "fine"] {
        assert!(measure(&home, name, &t).0);
    }
    let tracks = home.join("songs/hurt/tracks.bin");
    let whole = std::fs::read(&tracks).expect("tracks");
    let server = Server::start(&home);
    for keep in [0, 4, 8, 12, 1000, whole.len() / 2, whole.len() - 1] {
        std::fs::write(&tracks, &whole[..keep]).expect("cut");
        let (ok, text) = check_vocal(&home, "hurt", &t);
        assert!(
            !ok && text.contains("'hurt' is damaged") && !text.contains("panicked"),
            "{keep}: {text}"
        );
        let reply = checked(&server, "hurt", &t.vocal, "vocal");
        assert!(
            reply.status == 422 && error(&reply).contains("'hurt' is damaged"),
            "{keep}: {}",
            reply.status
        );
        let songs = server.get("/api/songs").json();
        assert_eq!(listed(&songs, "hurt")["damaged"]["what"], "song", "{keep}");
    }
    let reply = checked(&server, "fine", &t.vocal, "vocal");
    assert_eq!(reply.status, 200, "{}", error(&reply));
}

#[test]
fn saves_replace_files_instead_of_writing_into_them() {
    let dir = scratch("atomic");
    let (home, t) = (dir.join("home"), takes(&dir));
    assert!(measure(&home, "x", &t).0);
    assert!(check_vocal(&home, "x", &t).0);
    let song = home.join("songs/x");
    let names = ["reference.json", "tracks.bin", "check.json", "checks.jsonl", "timeline.html"];
    let before: Vec<Vec<u8>> = names
        .iter()
        .map(|n| {
            std::fs::hard_link(song.join(n), dir.join(n)).expect("link");
            std::fs::read(song.join(n)).expect("saved file")
        })
        .collect();
    let louder = Takes {
        full: dir.join("louder.wav"),
        inst: dir.join("quieter.wav"),
        vocal: dir.join("half.wav"),
    };
    wav(&louder.full, &mix(&SONG.inst, &scale(&SONG.vocal, 2.0)));
    wav(&louder.inst, &scale(&SONG.inst, -1.0));
    wav(&louder.vocal, &scale(&SONG.vocal, -6.0));
    assert!(measure(&home, "x", &louder).0);
    assert!(check_vocal(&home, "x", &louder).0);
    for (name, old) in names.iter().zip(&before) {
        assert!(
            std::fs::read(dir.join(name)).expect("old file") == *old,
            "{name} was written in place"
        );
    }
    let left: Vec<_> = std::fs::read_dir(&song)
        .expect("song dir")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.contains("tmp"))
        .collect();
    assert_eq!(left, Vec::<String>::new());
}

#[test]
fn an_upload_that_breaks_off_is_not_kept() {
    let dir = scratch("broken-upload");
    let (home, t) = (dir.join("home"), takes(&dir));
    let server = Server::start(&home);
    assert_eq!(measured(&server, "x", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    let before = server.get("/api/songs/x/audio/original").body;

    let mut s = TcpStream::connect(("127.0.0.1", server.port)).expect("connect");
    let head = format!(
        "PUT /api/songs/x/files/full?ext=wav HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nContent-Length: 100000\r\n\r\nRIFF",
        server.port
    );
    s.write_all(head.as_bytes()).expect("write");
    s.shutdown(std::net::Shutdown::Write).expect("hang up");
    let mut reply = String::new();
    let _ = s.read_to_string(&mut reply);
    assert!(reply.starts_with("HTTP/1.1 400"), "{reply}");
    assert!(server.get("/api/songs/x/audio/original").body == before, "the original changed");
    assert_eq!(server.post("/api/songs/x/reference", "{}").status, 200);
}

#[test]
fn every_listed_song_opens_and_no_name_leaves_the_songs_folder() {
    let dir = scratch("names");
    let (home, t) = (dir.join("home"), takes(&dir));
    let odd = [
        #[cfg(not(windows))]
        ("START:DASH!!", "START%3ADASH!!"),
        #[cfg(not(windows))]
        ("Hello, world?", "Hello%2C%20world%3F"),
        #[cfg(windows)]
        ("START#DASH!!", "START%23DASH!!"),
        #[cfg(windows)]
        ("Hello, world%", "Hello%2C%20world%25"),
        ("...Baby", "...Baby"),
    ];
    for (name, _) in odd {
        let (ok, text) = measure(&home, name, &t);
        assert!(ok, "{name}: {text}");
    }
    for name in ["../escaped", "a/b", "..", ".", ""] {
        let (ok, text) = measure(&home, name, &t);
        assert!(!ok && text.contains("isn't a usable song name"), "{name:?}: {text}");
        assert!(!check_vocal(&home, name, &t).0, "{name:?}");
    }
    let mut top: Vec<_> = std::fs::read_dir(&home).expect("home").flatten().map(|e| e.file_name()).collect();
    top.sort();
    assert_eq!(top, ["songs"]);

    let server = Server::start(&home);
    let songs = server.get("/api/songs").json();
    assert_eq!(songs["songs"].as_array().map(Vec::len), Some(odd.len()));
    for (name, url) in odd {
        listed(&songs, name);
        let open = server.get(&format!("/api/songs/{url}"));
        assert_eq!(open.status, 200, "{name}: {}", error(&open));
        let reply = checked(&server, url, &t.vocal, "vocal");
        assert_eq!(reply.status, 200, "{name}: {}", error(&reply));
    }
}

#[test]
fn a_new_original_never_uses_the_old_stem() {
    let dir = scratch("stem");
    let (home, t) = (dir.join("home"), takes(&dir));
    let other = dir.join("other.wav");
    wav(&other, &mix(&SONG.inst, &scale(&SONG.vocal, -2.0)));
    let server = Server::start(&home);
    let stem_used = || {
        let text = std::fs::read_to_string(home.join("songs/x/reference.json")).expect("reference");
        serde_json::from_str::<Value>(&text).expect("json")["meta"]["stem"] != Value::Null
    };

    let first = measured(&server, "x", &[("full", &t.full), ("inst", &t.inst), ("stem", &t.vocal)]);
    assert_eq!(first.status, 200, "{}", error(&first));
    assert!(stem_used());
    assert_eq!(server.post("/api/songs/x/reference", r#"{"sections":"0:00 All"}"#).status, 200);
    assert!(stem_used(), "measuring the same files again dropped the stem");

    let original = server.get("/api/songs/x/audio/original").body;
    let junk = dir.join("junk.wav");
    std::fs::write(&junk, b"not audio at all").expect("junk");
    assert_eq!(
        measured(&server, "x", &[("full", &junk), ("inst", &t.inst), ("stem", &t.vocal)]).status,
        422
    );
    assert!(
        server.get("/api/songs/x/audio/original").body == original,
        "a failed measure replaced the original"
    );

    let second = measured(&server, "x", &[("full", &other), ("inst", &t.inst)]);
    assert_eq!(second.status, 200, "{}", error(&second));
    assert!(!stem_used(), "the old stem was measured against the new original");
}

#[test]
fn a_failed_check_keeps_the_last_good_mix() {
    let dir = scratch("failed-check");
    let (home, t) = (dir.join("home"), takes(&dir));
    let junk = dir.join("junk.wav");
    std::fs::write(&junk, b"not audio at all").expect("junk");
    let server = Server::start(&home);
    assert_eq!(measured(&server, "x", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    let kept = || {
        ["audio/vocal", "rig"].map(|what| {
            let reply = server.get(&format!("/api/songs/x/{what}"));
            assert_eq!(reply.status, 200, "{what}");
            reply.body
        })
    };
    for (good, source) in [(&t.full, "mix"), (&t.vocal, "vocal")] {
        assert_eq!(checked(&server, "x", good, source).status, 200);
        let good = kept();
        assert_eq!(checked(&server, "x", &junk, source).status, 422);
        assert!(kept() == good, "{source}: the broken file replaced the good one");
        assert_eq!(server.get("/api/songs/x").json()["audio"]["vocal"]["available"], true);
    }
    // Nor does one that can't be written down.
    #[cfg(unix)]
    {
        let (good, takes) = (kept(), home.join("songs/x/takes"));
        let may = |write: bool| {
            let mut rights = std::fs::metadata(&takes).expect("the takes").permissions();
            std::os::unix::fs::PermissionsExt::set_mode(&mut rights, if write { 0o755 } else { 0o555 });
            std::fs::set_permissions(&takes, rights).expect("rights");
        };
        may(false);
        let failed = checked(&server, "x", &t.full, "mix");
        may(true);
        assert_eq!(failed.status, 422, "{}", error(&failed));
        assert!(kept() == good, "a check that failed left its sound beside the one before");
        // Nor does one that something ends from outside, and that says nothing about the file.
        assert_eq!(server.put_file("/api/songs/x/files/yours?ext=wav", &t.full).status, 200);
        let ended = std::thread::scope(|s| {
            let check = s.spawn(|| server.post("/api/songs/x/check", r#"{"source":"mix"}"#));
            let mut helper = String::new();
            while helper.is_empty() && !check.is_finished() {
                let out = Command::new("pgrep").args(["-P", &server.child.id().to_string()]).output();
                helper = String::from_utf8_lossy(&out.expect("pgrep").stdout).trim().into();
            }
            let _ = Command::new("kill").args(["-9", &helper]).status();
            check.join().expect("an answer")
        });
        assert_eq!(ended.status, 500, "{}", error(&ended));
        assert!(error(&ended).contains("try it again") && kept() == good, "{}", error(&ended));
    }
    // One that stops between its three files leaves none: the new sound is never beside the numbers of the last take.
    let takes = || server.get("/api/songs/x").json()["takes"].as_array().map(Vec::len);
    let (pack, before) = (home.join("songs/x/rig.bin"), takes());
    std::fs::remove_file(&pack).expect("the pack");
    std::fs::create_dir_all(pack.join("in the way")).expect("a folder");
    assert_eq!(checked(&server, "x", &t.full, "mix").status, 422);
    let song = server.get("/api/songs/x").json();
    assert_eq!([&song["check"], &song["report"]], [&Value::Null; 2]);
    assert_eq!([&song["audio"]["vocal"]["available"], &song["rig"]], [false; 2]);
    assert_eq!(takes(), before, "it stands among the takes");
    std::fs::remove_dir_all(&pack).expect("out of the way");
    assert_eq!(checked(&server, "x", &t.full, "mix").status, 200);
    let kept = std::fs::read_dir(home.join("songs/x/files")).expect("files").count();
    assert_eq!(kept, 3, "old uploads pile up");
}

/// The takes are copies of one check, put in place by hand: what counts is which of them are shown.
#[test]
fn the_takes_shown_are_the_last_twelve_that_can_be_set_beside_each_other() {
    let dir = scratch("takes");
    let (home, t) = (dir.join("home"), takes(&dir));
    let server = Server::start(&home);
    assert_eq!(measured(&server, "x", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    assert_eq!(checked(&server, "x", &t.vocal, "vocal").status, 200);
    let first = std::fs::read(home.join("songs/x/takes/1.json")).expect("take 1");
    let first: Value = serde_json::from_slice(&first).expect("json");
    let put = |file: &str, change: &dyn Fn(&mut Value)| {
        let mut check = first.clone();
        change(&mut check);
        std::fs::write(home.join("songs").join(file), check.to_string()).expect("put a check in place");
    };
    for n in 2..=15 {
        put(&format!("x/takes/{n}.json"), &|_| ());
    }
    halve(&home.join("songs/x/takes/9.json"));
    put("x/takes/10.json", &|other_lines| {
        other_lines["profile"]["phrases"][0][0] = 0.0.into()
    });
    let shown = |song: &Value| -> Vec<u64> {
        let all = song["takes"].as_array().expect("takes");
        all.iter().filter_map(|take| take["n"].as_u64()).collect()
    };
    let last_twelve = [2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15];
    assert_eq!(shown(&server.get("/api/songs/x").json()), last_twelve);

    // Another name writes the last check anew, and measuring the same files again removes it. It is a take already.
    assert_eq!(server.post("/api/songs/x/name", r#"{"to":"y"}"#).status, 200);
    let same = server.post("/api/songs/y/reference", "{}").json();
    assert_eq!((&same["check"], shown(&same)), (&Value::Null, last_twelve.to_vec()));

    // A meek that kept no takes leaves a last check that is in none of them, and doesn't say which off-vocal it had.
    // It was the one the song has now, so it goes with the others when that is replaced.
    put("y/check.json", &|older| {
        older["time"] = "2026-01-01T00:00:00Z".into();
        let check = older.as_object_mut().expect("a check");
        ["inst", "found"].map(|key| check.remove(key).expect(key));
    });
    let original = home.join("songs/y/reference.json");
    let mut older: Value = serde_json::from_slice(&std::fs::read(&original).expect("read")).expect("an original");
    older["meta"].as_object_mut().expect("its files").remove("wrong").expect("wrong");
    std::fs::write(&original, older.to_string()).expect("write");
    assert_eq!(shown(&server.get("/api/songs/y").json()).last(), Some(&16));

    // The lines are where they were, but every level was held against the louder music.
    let quieter = (dir.join("quieter full.wav"), dir.join("quieter inst.wav"));
    wav(&quieter.0, &scale(&mix(&SONG.inst, &SONG.vocal), -3.0));
    wav(&quieter.1, &scale(&SONG.inst, -3.0));
    let other = measured(&server, "y", &[("full", &quieter.0), ("inst", &quieter.1)]);
    assert_eq!(other.status, 200, "{}", error(&other));
    assert_eq!(shown(&other.json()), [0; 0], "they were held against the music before");

    let folder = home.join("songs/y/takes");
    let kept = || std::fs::read_dir(&folder).expect("takes").count();
    // A folder of takes that can't be listed is not an empty one, and after the highest number there is none.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let listed = |mode| std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(mode)).expect("mode");
        listed(0o300);
        let refused = checked(&server, "y", &t.vocal, "vocal");
        listed(0o700);
        assert_eq!((refused.status, kept()), (422, 16), "{}", error(&refused));
    }
    put("y/takes/4294967295.json", &|_| ());
    let refused = error(&checked(&server, "y", &t.vocal, "vocal"));
    assert!(refused.contains("no number comes after"), "{refused}");
    std::fs::remove_file(folder.join("4294967295.json")).expect("the highest");

    // A check that can't be saved is no take. A folder in the place of its file stands for a disk that says no.
    std::fs::create_dir_all(home.join("songs/y/check.json")).expect("in the way");
    assert_eq!(checked(&server, "y", &t.vocal, "vocal").status, 422);
    assert_eq!(kept(), 16);
}

#[test]
fn a_range_past_the_end_of_a_file_is_refused() {
    let dir = scratch("range");
    let (home, t) = (dir.join("home"), takes(&dir));
    let server = Server::start(&home);
    assert_eq!(measured(&server, "x", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    let size = std::fs::metadata(&t.full).expect("size").len() as usize;
    let ask = |range: String| server.send("GET", "/api/songs/x/audio/original", &[&format!("Range: {range}")], b"");

    for range in [
        format!("bytes={size}-"),
        format!("bytes={}-{}", size + 5, size + 9),
        "bytes=-0".into(),
    ] {
        let past = ask(range.clone());
        assert_eq!(past.status, 416, "{range}");
        assert!(past.head.contains(&format!("Content-Range: bytes */{size}")), "{}", past.head);
    }
    for range in [format!("bytes={}-{}", size - 100, size + 999), "bytes=-100".into()] {
        let tail = ask(range.clone());
        assert_eq!((tail.status, tail.body.len()), (206, 100), "{range}");
        assert!(
            tail.head
                .contains(&format!("Content-Range: bytes {}-{}/{size}", size - 100, size - 1))
        );
    }
    for range in ["bytes=9-3", "bytes=x-", "items=0-1"] {
        assert_eq!(ask(range.into()).status, 200, "{range}");
    }
}

#[test]
fn scratch_folders_are_removed_when_a_test_ends() {
    let dir = scratch("cleanup");
    let path = dir.to_path_buf();
    std::fs::write(path.join("big.wav"), [0u8; 16]).expect("file");
    drop(dir);
    assert!(!path.exists());
}

#[test]
fn the_documented_pnpm_commands_work_with_corepack() {
    // Corepack picks pnpm's version from the folder it starts in, so `-C ui` gets the wrong one.
    for (file, text) in [
        ("README.md", include_str!("../../../README.md")),
        ("check.sh", include_str!("../../../check.sh")),
    ] {
        assert!(!text.contains("pnpm -C") && !text.contains("pnpm --dir"), "{file}");
    }
}

/// A dry track of the demo song, as scripts/demo-song.mjs writes it.
fn dry(tracks: &Path, name: &str, channels: usize) -> Audio {
    let bytes = std::fs::read(tracks.join(format!("{name}.f32"))).expect("dry track");
    let samples = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let samples: Vec<f32> = samples.collect();
    Audio(std::array::from_fn(|side| {
        samples.chunks_exact(channels).map(|s| s[side % channels]).collect()
    }))
}

#[test]
#[ignore = "mixes the hosted page's demo song from MEEK_DEMO_TRACKS into MEEK_DEMO_OUT; run by scripts/demo.sh"]
fn write_the_demo_song() {
    let folder = |name: &str| PathBuf::from(std::env::var(name).expect("scripts/demo.sh says which folder"));
    let (tracks, out) = (folder("MEEK_DEMO_TRACKS"), folder("MEEK_DEMO_OUT"));
    std::fs::create_dir_all(&out).expect("demo dir");
    let dir = scratch("demo");
    let bright = Band {
        kind: Kind::HighShelf,
        freq: 5000.0,
        gain: 5.0,
        bw: 1.0,
    };
    let sung = scale(&compress(&eq(&dry(&tracks, "theirs", 1), &[bright]), -24.0, 4.0), 4.5);
    // The echo and the reverb are on sends of their own.
    let echoed = delay(&sung, 0.375, -10.0, -8.0);
    let echoes = Audio(std::array::from_fn(|c| {
        echoed.0[c].iter().zip(&sung.0[c]).map(|(a, b)| a - b).collect()
    }));
    let original = mix(&reverb(&sung, 1.4, -11.0, 1, -4.0), &echoes);
    let inst = dry(&tracks, "music", 2);
    let file = |name: &str| dir.join(format!("{name}.wav"));
    wav(&file("full"), &mix(&inst, &original));
    wav(&file("inst"), &inst);
    wav(&file("stem"), &original);
    wav(&file("yours"), &scale(&dry(&tracks, "yours", 1), -2.0));

    let server = Server::start(&dir.join("home"));
    let song = "/api/songs/Demo%20song";
    let upload = |role: &str| assert_eq!(server.put_file(&format!("{song}/files/{role}?ext=wav"), &file(role)).status, 200);
    ["full", "inst", "stem"].into_iter().for_each(upload);
    let made = server.post(
        &format!("{song}/reference"),
        r#"{"sections":"0:00 Intro, 0:08 Verse, 0:24 Chorus, 0:40 Break, 0:48 Chorus, 1:04 Outro"}"#,
    );
    assert_eq!(made.status, 200, "{}", String::from_utf8_lossy(&made.body));
    upload("yours");
    let checked = server.post(&format!("{song}/check"), r#"{"source":"vocal"}"#);
    assert_eq!(checked.status, 200, "{}", String::from_utf8_lossy(&checked.body));
    let mut checked = checked.json();
    checked["check"]["input"] = Value::from("demo-vocal.wav");
    std::fs::write(out.join("song.json"), checked.to_string()).expect("song.json");
    std::fs::write(out.join("songs.json"), server.get("/api/songs").body).expect("songs.json");
    std::fs::write(out.join("rig.bin"), server.get(&format!("{song}/rig")).body).expect("rig.bin");
    for which in ["original", "inst", "vocal", "voice"] {
        let audio = server.get(&format!("{song}/audio/{which}"));
        assert_eq!(audio.status, 200, "{which}");
        std::fs::write(out.join(format!("{which}.wav")), audio.body).expect("demo audio");
    }
}

#[test]
fn a_song_is_renamed_given_other_parts_deleted_and_brought_back_without_losing_a_file() {
    let dir = scratch("care");
    let home = dir.join("home");
    let t = takes(&dir);
    // A folder of another song, and in `deleted` one from long ago and one that isn't meek's.
    for folder in ["songs/Two", "deleted/at-1/Old", "deleted/mine"] {
        std::fs::create_dir_all(home.join(folder)).expect("folder");
    }
    let two = |which: &str| {
        std::fs::create_dir_all(home.join("songs/Two")).expect("folder");
        std::fs::write(home.join("songs/Two/reference.json"), which).expect("saved");
    };
    two("first");
    let server = Server::start(&home);
    assert!(!home.join("deleted/at-1").exists(), "30 days are over");
    for (role, file) in [("full", &t.full), ("inst", &t.inst)] {
        server.put_file(&format!("/api/songs/one/files/{role}?ext=wav"), file);
    }
    server.post("/api/songs/one/reference", r#"{"sections":"0:00 Verse"}"#);
    server.put_file("/api/songs/one/files/yours?ext=wav", &t.vocal);
    assert_eq!(server.post("/api/songs/one/check", r#"{"source":"vocal"}"#).status, 200);
    let sound = |name: &str| server.get(&format!("/api/songs/{name}/audio/original")).body.len() as u64;
    let whole = std::fs::metadata(&t.full).expect("original").len();

    for (to, status) in [("two", 409), ("../out", 400), ("a/b", 400), (".hidden", 400)] {
        assert_eq!(
            server.post("/api/songs/one/name", &format!(r#"{{"to":"{to}"}}"#)).status,
            status,
            "{to}"
        );
    }
    let other = ["Content-Type: application/json", "Origin: http://example.com"];
    assert_eq!(server.send("POST", "/api/songs/one/name", &other, br#"{"to":"Three"}"#).status, 403);
    assert_eq!(server.send("DELETE", "/api/songs/one", &other, b"").status, 403);
    assert_eq!(server.send("DELETE", "/api/songs/%2E%2E", &[], b"").status, 400);
    assert_eq!(sound("one"), whole, "nothing has moved");

    assert_eq!(
        server.post("/api/songs/one/name", r#"{"to":"One"}"#).status,
        200,
        "its own name in capitals"
    );
    assert_eq!(server.post("/api/songs/One/name", r#"{"to":"Night train"}"#).status, 200);
    assert_eq!(server.get("/api/songs/one").status, 404);
    assert_eq!(sound("Night%20train"), whole);
    // A new upload doesn't take the files that were measured from for leftovers.
    server.put_file("/api/songs/Night%20train/files/full?ext=wav", &t.vocal);
    assert_eq!(sound("Night%20train"), whole);

    let parts = server
        .post("/api/songs/Night%20train/parts", r#"{"sections":"0:00 intro, 0:05 hook"}"#)
        .json();
    let named = |rows: &Value, at: usize| {
        rows.as_array()
            .expect("parts")
            .iter()
            .map(|row| row[at].clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(named(&parts["sections"], 2), ["intro", "hook"]);
    assert_eq!(
        parts["report"]["sections"][1]["name"], "hook",
        "the last check is read by the new parts"
    );
    let rig = Rig::from_bytes(&server.get("/api/songs/Night%20train/rig").body).expect("rig");
    assert_eq!(
        rig.reference.sections.iter().map(|s| s.2.as_str()).collect::<Vec<_>>(),
        ["intro", "hook"]
    );
    assert_eq!(server.post("/api/songs/Night%20train/parts", r#"{"sections":"later"}"#).status, 400);

    assert_eq!(server.send("DELETE", "/api/songs/Night%20train", &[], b"").status, 200);
    // A second delete empties what is old enough again, and the first one is not.
    assert_eq!(server.send("DELETE", "/api/songs/Two", &[], b"").status, 200);
    // A file browser that has looked into these folders leaves a file of its own in them.
    std::fs::write(home.join("songs/.DS_Store"), b"x").expect("stray file");
    for bin in std::fs::read_dir(home.join("deleted")).expect("deleted").flatten() {
        if bin.path().join("Night train").is_dir() {
            std::fs::write(bin.path().join(".DS_Store"), b"x").expect("stray file");
        }
    }
    let songs = server.get("/api/songs").json();
    assert_eq!(songs["songs"], Value::Array(Vec::new()));
    assert!(
        songs["deleted"]
            .as_array()
            .expect("deleted")
            .iter()
            .any(|one| one["name"] == "Night train" && one["days"] == 30)
    );
    assert!(home.join("deleted/mine").is_dir());

    // A vocal for it, as from a tab that still has it open, is refused. A folder that an upload left anyway makes way.
    let late = server.put_file("/api/songs/Night%20train/files/yours?ext=wav", &t.vocal);
    assert_eq!(late.status, 404);
    server.put_file("/api/songs/Night%20train/files/full?ext=wav", &t.full);
    // With anything else in it, it may be a song that can be mended, and stays.
    std::fs::write(home.join("songs/Night train/tracks.bin"), b"x").expect("file");
    assert_eq!(server.send("DELETE", "/api/songs/Night%20train", &[], b"").status, 404);
    assert_eq!(server.post("/api/deleted/Night%20train/restore", "{}").status, 409);
    std::fs::remove_file(home.join("songs/Night train/tracks.bin")).expect("file");
    assert_eq!(
        server.post("/api/deleted/night%20train/restore", "{}").json()["name"],
        "Night train"
    );
    assert_eq!(server.post("/api/deleted/Night%20train/restore", "{}").status, 404);
    // Of two deleted songs of one name, the one that is asked for comes back.
    two("second");
    assert_eq!(server.send("DELETE", "/api/songs/Two", &[], b"").status, 200);
    let waits = server.get("/api/songs").json()["deleted"].clone();
    assert_eq!(
        waits.as_array().map(Vec::len),
        Some(2),
        "the folder that made way is no song: {waits}"
    );
    let older = format!(r#"{{"at":{}}}"#, waits[1]["at"]);
    assert_eq!(server.post("/api/deleted/Two/restore", &older).status, 200);
    let back_as = std::fs::read_to_string(home.join("songs/Two/reference.json")).expect("saved");
    assert_eq!(back_as, "first");
    let back = server.get("/api/songs/Night%20train").json();
    assert_eq!(named(&back["sections"], 2), ["intro", "hook"]);
    assert_eq!(sound("Night%20train"), whole);
    assert_eq!(server.post("/api/songs/Night%20train/check", r#"{"source":"vocal"}"#).status, 200);
}

/// A made-up song in a reverb, and a take of it that is 30 ms late, leans to one side and was sung in a room with a fan.
fn sung(dir: &Path) -> (Takes, Audio) {
    let (inst, tone, _) = synth_song(40.0, 7);
    let t = Takes {
        full: dir.join("full.wav"),
        inst: dir.join("inst.wav"),
        vocal: dir.join("vocal.wav"),
    };
    wav(&t.full, &mix(&inst, &reverb(&tone, 1.4, -12.0, 1, -4.0)));
    wav(&t.inst, &inst);
    let late = |side: &Vec<f32>, by: f32| [vec![0.0; 30 * SR / 1000], side.iter().map(|x| by * x).collect()].concat();
    let noisy = mix(&tone, &shaped_noise(&mut Rng::new(3), 40.0, 0.0, 0.003));
    wav(&t.vocal, &Audio([late(&noisy.0[0], 0.6), late(&noisy.0[1], 0.4)]));
    (t, tone)
}

fn finished(server: &Server, name: &str, take: &Value, how: Value) -> Reply {
    let mut ask = json!({ "take": take, "chain": Chain::usual(), "yours": {}, "anyway": false });
    let all = ask.as_object_mut().expect("an object");
    all.extend(how.as_object().cloned().expect("an object"));
    server.post(&format!("/api/songs/{name}/finish"), &ask.to_string())
}

#[test]
fn the_page_gets_the_song_that_the_command_makes_and_it_goes_with_its_take() {
    let dir = scratch("finish");
    let (t, _) = sung(&dir);
    let home = dir.join("home");
    let server = Server::start(&home);
    assert_eq!(measured(&server, "one", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    // Dropped again before it became a song, so nobody ever hears of a number for it.
    assert_eq!(checked(&server, "one", &t.vocal, "vocal").status, 200);
    let song = checked(&server, "one", &t.vocal, "vocal").json();
    assert!(song["finished"].is_null() && song["music"][0].is_number(), "{}", song["music"]);
    let row = || server.get("/api/songs").json()["songs"][0].clone();
    assert!(row()["finished"].is_null() && row()["saved"].is_null() && row()["fixes"].is_number());
    let take = &song["check"]["time"];

    // The page's blocks, with the EQ off. The command measures everything itself, in a home of its own.
    let mut chain = Chain::usual();
    chain.steps[0].on = false;
    let made = finished(&server, "one", take, json!({ "chain": chain }));
    assert_eq!(made.status, 200, "{}", error(&made));
    let made = made.json();
    let out = dir.join("out.wav");
    let paths = [&t.full, &t.inst, &t.vocal, &out].map(|path| path.to_string_lossy());
    let [full, inst, vocal, to] = paths.each_ref().map(|path| &**path);
    let args = [
        "finish", "one", "--full", full, "--inst", inst, "--vocal", vocal, "--out", to, "--no-eq",
    ];
    let (ok, text) = meek(&dir.join("other"), &args);
    assert!(ok, "{text}");
    let sound = |song: &Value| {
        let id = song["id"].as_str().expect("an id");
        server.get(&format!("/api/songs/one/finished?id={id}"))
    };
    assert!(
        sound(&made).body == std::fs::read(&out).expect("the command's song"),
        "another song than the command's"
    );
    assert_eq!(made["file"], "one take 1 finished.wav");
    assert_eq!(server.get("/api/songs/one").json()["finished"], made);

    // What you have set stays, and there is one song at a time.
    let mine = json!({ "blocks": [5], "moves": false, "keeps": [2] });
    let mut with_mine = json!(chain);
    with_mine["sends"][0]["own"] = json!([{ "part": "A", "set": { "send": -15.0 } }]);
    let how = json!({ "chain": with_mine, "yours": { "level": 6.0 }, "mine": mine });
    let began = Instant::now();
    let louder = std::thread::scope(|s| {
        let louder = s.spawn(|| finished(&server, "one", take, how).json());
        let mut before = Duration::ZERO;
        while !louder.is_finished() {
            let open = server.get("/api/songs/one").json();
            if open["finished"] == made {
                before = began.elapsed();
            }
        }
        // A page that is loaded meanwhile waits for the new song, and gets no old one that is gone a moment later.
        assert!(before < began.elapsed() / 2, "{before:?} of {:?}", began.elapsed());
        louder.join().expect("a song")
    });
    assert_eq!((&louder["chain"]["fader"]["set"]["level"], &louder["mine"]), (&json!(6.0), &mine));
    assert_eq!(louder["chain"]["sends"][0]["own"], with_mine["sends"][0]["own"]);
    assert_eq!(louder["file"], "one take 1 finished 2.wav");
    assert_eq!((sound(&made).status, sound(&louder).status), (404, 200));
    // Without room for another one, the one before is still whole.
    let folder = home.join("songs/one");
    let [left, new, empty] = [".tmp-1-0-finished.wav", ".tmp-2-0-finished.wav", "takes/7.json"].map(|file| folder.join(file));
    let earlier = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for (tmp, is_old) in [(&left, true), (&new, false), (&empty, true)] {
        std::fs::write(tmp, if tmp == &empty { "" } else { "half a song" }).expect("left behind");
        let file = std::fs::File::options().write(true).open(tmp).expect("left behind");
        file.set_modified(if is_old { earlier } else { std::time::SystemTime::now() })
            .expect("a time");
    }
    #[cfg(unix)]
    {
        let may = |write: bool| {
            let mut rights = std::fs::metadata(&folder).expect("the song").permissions();
            std::os::unix::fs::PermissionsExt::set_mode(&mut rights, if write { 0o755 } else { 0o555 });
            std::fs::set_permissions(&folder, rights).expect("rights");
        };
        may(false);
        let failed = finished(&server, "one", take, json!({}));
        may(true);
        assert_eq!((failed.status, sound(&louder).status), (500, 200), "{}", error(&failed));
    }

    assert_eq!(finished(&server, "one", take, json!({})).status, 200);
    assert!(
        !left.exists() && !empty.exists() && new.exists(),
        "what another meek may be writing stays"
    );
    assert_eq!(finished(&server, "one", &json!("2026-01-01T00:00:00Z"), json!({})).status, 409);
    assert_eq!(server.post("/api/songs/one/name", r#"{"to":"two"}"#).status, 200);
    assert_eq!(server.get("/api/songs/two").json()["finished"]["file"], "two take 1 finished 3.wav");

    // Which song was saved only the page knows. The list says it of that song and of no other from the same take.
    let last = server.get("/api/songs/two").json()["finished"].clone();
    let save = |id: &Value, take: &Value| {
        server
            .post("/api/songs/two/saved", &json!({ "take": take, "id": id }).to_string())
            .status
    };
    let state = || [&row()["finished"]["no"], &row()["finished"]["saved"], &row()["saved"]].map(Clone::clone);
    // An older meek wrote no such list. Its song has its number all the same, and is saved like any other.
    let list = home.join("songs/two/made.json");
    std::fs::remove_file(&list).expect("the list");
    assert_eq!(server.get("/api/songs/two").json()["numbered"], json!([take]));
    assert_eq!((save(&louder["id"], take), state()), (200, [json!(1), json!(false), json!(1)]));
    let saved = (200, [json!(1), json!(true), json!(1)]);
    assert_eq!((save(&last["id"], take), state()), saved);
    assert_eq!((save(&louder["id"], take), state()), saved, "an older one from another window");
    assert_eq!(save(&last["id"], &json!("another take")), 404);
    // Without its sound it is no finished song, and how its blocks were set is still known.
    let sound = home.join("songs/two/finished.wav");
    std::fs::write(&sound, &std::fs::read(&sound).expect("the sound")[..100_000]).expect("half of it");
    let url = format!("/api/songs/two/finished?id={}", last["id"].as_str().expect("an id"));
    assert!(row()["finished"].is_null() && server.get(&url).status == 404);
    std::fs::remove_file(sound).expect("the sound");
    assert!(row()["finished"].is_null() && server.get("/api/songs/two").json()["finished"]["chain"].is_object());

    let next = checked(&server, "two", &t.vocal, "vocal").json();
    assert!(next["finished"].is_null() && !home.join("songs/two/finished.json").exists());
    assert_eq!((&row()["finished"], &row()["saved"]), (&Value::Null, &json!(1)));
    let second = finished(&server, "two", &next["check"]["time"], json!({})).json();
    assert_eq!(second["file"], "two take 2 finished.wav");
    let numbered = &server.get("/api/songs/two").json()["numbered"];
    assert_eq!(numbered, &json!([take, next["check"]["time"]]));
    // It keeps its number when it goes, also if nobody has written that down before.
    std::fs::remove_file(&list).expect("the list");
    let third = checked(&server, "two", &t.vocal, "vocal").json();
    assert_eq!(third["numbered"], json!([next["check"]["time"]]));
    // Two takes can come within a second, and the page asks for one of them by its time.
    let is_whole = |song: &Value| song["check"]["time"].as_str().is_none_or(|time| time.ends_with(".000Z"));
    assert!(!is_whole(&song) || !is_whole(&next), "{}", next["check"]["time"]);
}

/// Drops a file under a name of its own, as the page does before there is a song.
fn dropped(server: &Server, n: usize, name: &str, file: &Path) -> Value {
    let reply = server.put_file(&format!("/api/new/{n}?name={}", name.replace(' ', "%20")), file);
    assert_eq!(reply.status, 200, "{}", error(&reply));
    reply.json()
}

/// The files that wait, as a page that was loaded again asks for them.
fn looked(server: &Server) -> Value {
    server.post("/api/new/look", "").json()
}

/// What meek takes each file for, by its place.
fn taken_for(tray: &Value) -> Vec<Value> {
    let files = tray["files"].as_array().expect("files");
    files.iter().map(|file| file["is"].clone()).collect()
}

#[test]
fn three_files_without_names_become_a_finished_song_and_the_next_take_of_it() {
    let dir = scratch("new");
    let (t, tone) = sung(&dir);
    // Yours is another voice than the original's: nobody sings a line twice in the very same pitch.
    let (_, yours, _) = synth_song_moved(40.0, 7, 0.2);
    wav(&t.vocal, &mix(&yours, &shaped_noise(&mut Rng::new(3), 40.0, 0.0, 0.003)));
    let home = dir.join("home");
    let mut server = Server::start(&home);
    let make = |server: &Server, tray: &Value, how: Value| {
        let mut ask = json!({ "id": tray["id"] });
        ask.as_object_mut()
            .expect("an object")
            .extend(how.as_object().cloned().expect("an object"));
        server.post("/api/new", &ask.to_string())
    };

    // In any order, and one of them isn't sound at first.
    let text = dir.join("text.wav");
    std::fs::write(&text, "not a sound file").expect("text file");
    dropped(&server, 1, "Voice Memo 14.wav", &t.vocal);
    let wrong = dropped(&server, 2, "off.wav", &text);
    assert_eq!(wrong["files"][1]["wrong"], "this can't be read. is it a sound file?");
    assert_eq!(make(&server, &wrong, json!({})).json()["n"], 2);
    let two = dropped(&server, 2, "off.wav", &t.inst);
    assert_eq!((taken_for(&two), &two["ask"]), (vec!["you".into(), Value::Null], &Value::Null));
    // A meek that is stopped finds them again.
    drop(std::mem::replace(&mut server, Server::start(&home)));
    let tray = dropped(&server, 3, "Night Train.wav", &t.full);
    assert_eq!(taken_for(&tray), ["you", "off-vocal", "original"]);
    assert_eq!(
        (&tray["says"], &tray["name"]),
        (&"all three are here".into(), &"Night Train".into())
    );
    assert_eq!(tray["files"][2]["says"], "the singer is in this one");
    let picture = tray["files"][0]["outline"].as_array().map(Vec::len);
    assert!(picture.is_some_and(|n| n.abs_diff(800) < 5), "20 a second: {picture:?}");
    assert_eq!(looked(&server), tray);
    // What you say counts, and two files swap their places. No song is made of that by accident.
    let swapped = server.post("/api/new/3", r#"{"is":"off-vocal"}"#).json();
    assert_eq!(taken_for(&swapped), ["you", "original", "off-vocal"]);
    assert_eq!(make(&server, &swapped, json!({})).status, 422);
    let tray = server.post("/api/new/3", r#"{"is":null}"#).json();
    assert_eq!(taken_for(&tray), ["you", "off-vocal", "original"]);

    assert_eq!(make(&server, &two, json!({})).status, 409, "other files than the page shows");
    let made = make(&server, &tray, json!({}));
    assert_eq!(made.status, 200, "{}", error(&made));
    let made = made.json();
    assert_eq!(
        (&made["name"], made["takes"].as_array().map(Vec::len)),
        (&"Night Train".into(), Some(1))
    );
    // What the sorting found is what adding the song by hand finds.
    let (ok, text) = measure(&dir.join("other"), "Night Train", &t);
    assert!(ok, "{text}");
    let kept = |home: &Path| -> Value {
        let text = std::fs::read(home.join("songs/Night Train/reference.json")).expect("saved");
        serde_json::from_slice(&text).expect("json")
    };
    let (one, other) = (kept(&home), kept(&dir.join("other")));
    assert_eq!(one["profile"], other["profile"]);
    assert_eq!(
        (&one["meta"]["lag_ms"], &one["meta"]["wrong"]),
        (&other["meta"]["lag_ms"], &other["meta"]["wrong"])
    );
    let song = finished(&server, "Night%20Train", &made["check"]["time"], json!({}));
    assert_eq!(song.status, 200, "{}", error(&song));
    assert_eq!(song.json()["file"], "Night Train take 1 finished.wav");
    assert_eq!(taken_for(&looked(&server)), Vec::<Value>::new());

    // The same two files again, whatever they are called, are its next take.
    dropped(&server, 1, "a.wav", &t.inst);
    dropped(&server, 2, "b.wav", &t.vocal);
    dropped(&server, 3, "c.wav", &t.full);
    let singer = dir.join("singer.wav");
    wav(&singer, &tone);
    // What else you give is not dropped without a word: the singer alone, and the parts.
    dropped(&server, 4, "d.wav", &singer);
    let again = server.post("/api/new/4", r#"{"is":"singer"}"#).json()["id"].clone();
    let again = json!({ "id": again, "known": looked(&server)["known"] });
    assert_eq!(again["known"], "Night Train");
    // A meek that is stopped here has the files and the take, and a second press makes no other one.
    let (new, aside) = (home.join("new"), dir.join("aside"));
    std::fs::create_dir(&aside).expect("a folder");
    let all = |from: &Path, to: &Path| {
        for file in std::fs::read_dir(from).expect("a folder").flatten() {
            std::fs::hard_link(file.path(), to.join(file.file_name())).expect("a link");
        }
    };
    all(&new, &aside);
    for press in ["the first", "the second"] {
        let reply = make(&server, &again, json!({ "name": "Another", "sections": "0:00 one, 0:20 two" }));
        assert_eq!(reply.status, 200, "{press}: {}", error(&reply));
        let song = reply.json();
        let takes = std::fs::read_dir(home.join("songs/Night Train/takes")).expect("takes");
        assert_eq!((&song["name"], takes.count()), (&"Night Train".into(), 2), "{press}");
        assert_eq!(song["sections"][1][2], "two");
        assert!(kept(&home)["meta"]["stem"].is_string());
        if press == "the first" {
            all(&aside, &new);
        }
    }

    // Another take asks for no file but yours. If you want that, the same two are a song of their own, here without a take.
    let next = server.post("/api/new/again", r#"{"song":"Night Train"}"#).json();
    assert_eq!(
        (taken_for(&next), &next["says"], &next["known"], &next["files"][0]["file"]),
        (
            vec!["original".into(), "off-vocal".into()],
            &"only your voice is missing".into(),
            &"Night Train".into(),
            &"c.wav".into()
        )
    );
    let next = dropped(&server, 3, "memo.wav", &t.vocal);
    let own = make(&server, &next, json!({ "name": "Slow", "own": true, "unsung": true }));
    assert_eq!(
        (own.status, &own.json()["name"], &own.json()["check"]),
        (200, &"Slow".into(), &Value::Null),
        "{}",
        error(&own)
    );
    let next = server.post("/api/new/again", r#"{"song":"Slow"}"#).json();
    assert_eq!(next["known"], "Slow", "and it has a next take too");
    server.send("DELETE", "/api/new", &[], b"");

    // Another song of that name is not written over it. Without a vocal it waits in the list for one.
    let (full, inst) = (dir.join("full2.wav"), dir.join("inst2.wav"));
    wav(&full, &mix(&SONG.inst, &SONG.vocal));
    wav(&inst, &SONG.inst);
    dropped(&server, 1, "night train.wav", &full);
    let third = dropped(&server, 2, "x.wav", &inst);
    assert_eq!(
        (&third["taken"], &third["says"]),
        (&"Night Train".into(), &"only your voice is missing".into())
    );
    assert_eq!(make(&server, &third, json!({})).status, 409);
    assert_eq!(make(&server, &third, json!({ "name": "../out" })).status, 400);
    // What is on its way in while the song is made stays.
    let sound = std::fs::read(&t.vocal).expect("a vocal");
    let mut slow = TcpStream::connect(("127.0.0.1", server.port)).expect("connect");
    let head = format!(
        "PUT /api/new/3?name=slow.wav HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
        server.port,
        sound.len()
    );
    slow.write_all(head.as_bytes()).expect("write");
    slow.write_all(&sound[..sound.len() / 2]).expect("write");
    let is_coming = || std::fs::read_dir(&new).expect("new").flatten().count() == 4;
    (0..200)
        .take_while(|_| !is_coming())
        .for_each(|_| std::thread::sleep(Duration::from_millis(10)));
    assert!(is_coming(), "two files, the list and the one on its way");
    let alone = make(&server, &third, json!({ "name": "Tomorrow" }));
    assert_eq!((alone.status, &alone.json()["check"]), (200, &Value::Null), "{}", error(&alone));
    slow.write_all(&sound[sound.len() / 2..]).expect("write");
    let mut reply = String::new();
    slow.read_to_string(&mut reply).expect("a reply");
    assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
    assert_eq!(taken_for(&looked(&server)), ["you"]);
    server.send("DELETE", "/api/new", &[], b"");
    // The singer alone waits for your take, because what was made of the song goes when it is measured again.
    let parts = server.post("/api/songs/Tomorrow/parts", r#"{"sections":"0:00 one, 0:20 two"}"#);
    assert_eq!(parts.status, 200, "{}", error(&parts));
    let [voice, tracks, about] = ["voice.wav", "tracks.bin", "reference.json"].map(|file| home.join("songs/Tomorrow").join(file));
    let before = std::fs::read(&about).expect("saved");
    dropped(&server, 1, "a.wav", &full);
    dropped(&server, 2, "b.wav", &inst);
    dropped(&server, 3, "c.wav", &singer);
    let with = server.post("/api/new/3", r#"{"is":"singer"}"#).json();
    assert_eq!((&with["known"], make(&server, &with, json!({})).status), (&"Tomorrow".into(), 409));
    assert_eq!(std::fs::read(&about).expect("saved"), before);
    // A meek that is ended while it saves the song leaves some of its files behind, as this one does that can't write them all. The
    // voice from before is not among them, and the same two files make it whole, with the parts it had.
    let same = server.send("DELETE", "/api/new/3", &[], b"").json();
    std::fs::remove_file(&tracks).expect("the numbers");
    std::fs::create_dir(&tracks).expect("a folder in their place");
    assert_ne!(make(&server, &same, json!({})).status, 200);
    assert!(std::fs::read(&about).expect("saved") != before && !voice.exists());
    std::fs::remove_dir(&tracks).expect("the folder");
    let same = looked(&server);
    let whole = make(&server, &same, json!({}));
    assert_eq!((&same["known"], whole.status), (&"Tomorrow".into(), 200), "{}", error(&whole));
    assert_eq!(whole.json()["sections"][1][2], "two");
    assert!(voice.is_file());
    let songs = server.get("/api/songs").json();
    assert_eq!(songs["songs"].as_array().map(Vec::len), Some(3));
    assert_eq!(listed(&songs, "Tomorrow")["checked"], Value::Null);
}

#[test]
fn a_file_without_a_song_stays_in_its_folder_and_goes_after_a_day() {
    let dir = scratch("tray");
    let home = dir.join("home");
    let server = Server::start(&home);
    let voice = dir.join("voice.wav");
    wav(&voice, &SONG.vocal);
    let other = server.send("PUT", "/api/new/1?name=x.wav", &["Origin: http://evil.example"], b"x");
    assert_eq!(other.status, 403);
    for (path, status) in [("5?name=x.wav", 404), ("x?name=x.wav", 404), ("1", 400)] {
        assert_eq!(server.send("PUT", &format!("/api/new/{path}"), &[], b"x").status, status, "{path}");
    }
    // It is refused by what it says of itself, before any of it is kept.
    let mut s = TcpStream::connect(("127.0.0.1", server.port)).expect("connect");
    let head = format!(
        "PUT /api/new/1?name=x.wav HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nContent-Length: {}\r\n\r\nRIFF",
        server.port,
        (1u64 << 30) + 1
    );
    s.write_all(head.as_bytes()).expect("write");
    s.shutdown(std::net::Shutdown::Write).expect("hang up");
    let mut reply = String::new();
    let _ = s.read_to_string(&mut reply);
    assert!(reply.starts_with("HTTP/1.1 413"), "{reply}");

    let tray = dropped(&server, 1, "..%2F..%2Fout.a%2Fb", &voice);
    assert_eq!(tray["files"][0]["file"], "../../out.a/b");
    let names = |folder: &Path| -> Vec<String> {
        let all = std::fs::read_dir(folder).into_iter().flatten().flatten();
        all.map(|e| e.file_name().to_string_lossy().into_owned()).collect()
    };
    assert_eq!(names(&home), ["new"]);
    assert_eq!(names(&home.join("new")).len(), 2, "the file, and what is known of it");

    let list = std::fs::File::options()
        .write(true)
        .open(home.join("new/tray.json"))
        .expect("the list");
    let long_ago = std::time::SystemTime::now() - Duration::from_secs(25 * 3600);
    list.set_modified(long_ago).expect("a day ago");
    assert_eq!(looked(&server)["files"], json!([]));
    assert!(!home.join("new").exists());
}

#[test]
fn a_wrong_file_is_named_when_it_is_added_and_the_others_stay() {
    let dir = scratch("named");
    let (t, tone) = sung(&dir);
    let server = Server::start(&dir.join("home"));
    let kind = |song: &Value| song["wrong"]["kind"].as_str().map(String::from);
    let is_full = || server.get("/api/songs/one/audio/original").body == std::fs::read(&t.full).expect("the original");
    let again = |how: Value| {
        let reply = server.post("/api/songs/one/reference", &how.to_string());
        assert_eq!(reply.status, 200, "{}", error(&reply));
        reply.json()
    };

    let song = measured(&server, "one", &[("full", &t.inst), ("inst", &t.full)]).json();
    assert_eq!(kind(&song).as_deref(), Some("swapped"), "{}", song["wrong"]);
    let list = server.get("/api/songs").json();
    assert_eq!(kind(listed(&list, "one")).as_deref(), Some("swapped"));
    let vocal = checked(&server, "one", &t.vocal, "vocal").json();
    // On a full disk the files stay as they are, and the vocal with them.
    #[cfg(unix)]
    {
        let limited = std::process::Command::new("sh")
            .args(["-c", r#"ulimit -f 8192 && exec "$0" "$@""#, env!("CARGO_BIN_EXE_meek")])
            .args(["reference", "one", "--full"])
            .args([&t.full, Path::new("--inst"), &t.inst])
            .env("MEEK_HOME", dir.join("home"))
            .output()
            .expect("a shell");
        let still = server.get("/api/songs/one").json();
        assert!(!limited.status.success() && kind(&still).is_some() && still["check"] == vocal["check"]);
    }
    // Whoever goes on with them can still turn them round.
    let gone_on = server.post("/api/songs/one/anyway", "").json();
    assert!(gone_on["wrong"].is_null() && gone_on["swapped"] == true);
    // One press, and nothing is sent twice: the vocal is there too. A second window that presses it later changes nothing.
    for _ in 0..2 {
        let song = again(json!({ "swap": true }));
        assert!(kind(&song).is_none() && is_full(), "{}", song["wrong"]);
        assert!(song["check"]["wrong"].is_null() && song["check"]["time"].is_string() && song["check"]["time"] != vocal["check"]["time"]);
    }

    // Another song's off-vocal. The original stays, though the two were the other way round when they came.
    let other = dir.join("other.wav");
    wav(&other, &synth_song(40.0, 5).0);
    assert_eq!(server.put_file("/api/songs/one/files/inst?ext=wav", &other).status, 200);
    // No voice can be heard between these two, and that is not what the person has to know.
    let refused = server.post("/api/songs/one/reference", r#"{"sent":["inst"]}"#);
    assert_eq!(
        (refused.status, &refused.json()["file"]),
        (422, &json!("inst")),
        "{}",
        error(&refused)
    );
    assert!(
        error(&refused).contains("not the music of this original. pick the off-vocal"),
        "{}",
        error(&refused)
    );
    let own = dir.join("own.wav");
    wav(&own, &tone);
    assert_eq!(server.put_file("/api/songs/one/files/stem?ext=wav", &own).status, 200);
    let song = again(json!({ "sent": ["inst", "stem"] }));
    assert!(kind(&song).as_deref() == Some("strangers") && is_full(), "{}", song["wrong"]);
    // Whoever is sure of it says so once, and `finish` doesn't ask again.
    assert!(kind(&server.post("/api/songs/one/anyway", "").json()).is_none());
    let song = checked(&server, "one", &t.vocal, "vocal").json();
    let made = finished(&server, "one", &song["check"]["time"], json!({}));
    assert_eq!(made.status, 200, "{}", error(&made));
    // And the next take doesn't either.
    let next = server.post("/api/new/again", r#"{"song":"one"}"#).json();
    assert_eq!(
        (&next["wrong"], &next["says"]),
        (&Value::Null, &"only your voice is missing".into())
    );
}

#[test]
fn a_song_that_the_page_cannot_finish_says_why() {
    let dir = scratch("unfinished");
    let (t, tone) = sung(&dir);
    let home = dir.join("home");
    let server = Server::start(&home);
    assert_eq!(measured(&server, "one", &[("full", &t.full), ("inst", &t.inst)]).status, 200);
    let whole = dir.join("mix.wav");
    let (off, _, _) = synth_song(40.0, 7);
    wav(&whole, &mix(&off, &tone));
    let ask = |song: &Value, how: Value| finished(&server, "one", &song["check"]["time"], how);

    // With `says`, the page offers to go on anyway. That is only for files that look wrong.
    let song = checked(&server, "one", &whole, "vocal").json();
    assert_eq!(
        song["check"]["wrong"]["kind"], "mixed",
        "said at the check, before anybody presses finish"
    );
    let of_another = std::fs::read(home.join("songs/one/rig.bin")).expect("a pack");
    let refused = ask(&song, json!({}));
    assert!(refused.status == 422 && error(&refused).contains("in your vocal") && refused.json()["says"].is_array());
    assert_eq!(ask(&song, json!({ "anyway": true })).status, 200);
    let song = checked(&server, "one", &whole, "mix").json();
    let refused = ask(&song, json!({ "anyway": true }));
    assert!(refused.status == 422 && error(&refused).contains("drop your vocal alone") && refused.json()["says"].is_null());

    // An older meek kept neither how loud the original is nor what the file of a take told, and left a take as it came.
    let straight = dir.join("straight.wav");
    wav(&straight, &tone);
    let song = checked(&server, "one", &straight, "vocal").json();
    let folder = home.join("songs/one");
    let forget = |file: &str, at: &str, keys: &[&str]| {
        let path = folder.join(file);
        let mut saved: Value = serde_json::from_slice(&std::fs::read(&path).expect("saved")).expect("json");
        let from = saved.pointer_mut(at).and_then(Value::as_object_mut).expect("an object");
        keys.iter().for_each(|key| assert!(from.remove(*key).is_some(), "{key}"));
        std::fs::write(&path, saved.to_string()).expect("written");
    };
    forget("reference.json", "/meta", &["loudness", "sits", "music", "wrong"]);
    // The last check, and the take that it is kept as.
    let both = ["check.json", "takes/3.json"];
    let mixed = || {
        both.map(|file| serde_json::from_slice::<Value>(&std::fs::read(folder.join(file)).expect("saved")).expect("json")["mixed"].clone())
    };
    let known = mixed();
    for file in both {
        forget(file, "", &["found", "mixed"]);
    }
    let now = || server.get("/api/songs/one").json();
    assert!(
        now()["music"].is_null() && now()["check"]["looked"] == false,
        "the page has to know"
    );
    let upload = |role: &str| {
        let mut all = std::fs::read_dir(folder.join("files")).expect("files").flatten().map(|e| e.path());
        all.find(|p| p.display().to_string().contains(role)).expect("an upload")
    };
    let read = |path: &Path| std::fs::read(path).expect("a file of the song");
    // Nothing is kept that was worked out from a file that isn't the song's, or it would be refused with the right one too.
    let (reference, full) = (folder.join("reference.json"), upload("full"));
    let (before, original) = (read(&reference), read(&full));
    std::fs::copy(upload("inst"), &full).expect("another file with its name");
    let refused = ask(&song, json!({}));
    assert!(
        refused.status == 422 && error(&refused).contains("the original at") && error(&refused).contains("is not the one"),
        "{}",
        error(&refused)
    );
    assert!(read(&reference) == before, "another file's numbers are written down");
    std::fs::write(&full, original).expect("the original is back");

    // The file of the take is still here, so it is listened to once more, and stays the same take.
    let made = ask(&song, json!({})).json();
    assert!(made["id"].is_string() && !made["says"].to_string().contains("older meek"), "{made}");
    let after = now();
    assert_eq!(after["music"], song["music"], "worked out once more, and kept");
    assert_eq!([&after["takes"], &after["check"]], [&song["takes"], &song["check"]]);
    assert!(
        known.iter().all(|one| one["asks"].is_array()) && mixed() == known,
        "the checks after it are told of its EQ again"
    );
    // Without that file, or with another take under its name, the sound there is has to do.
    forget("check.json", "", &["found"]);
    let sound = read(&folder.join("vocal.wav"));
    let yours = upload("yours");
    std::fs::copy(&whole, &yours).expect("another take");
    for _ in 0..2 {
        let made = ask(&song, json!({})).json();
        assert!(made["says"].to_string().contains("older meek"), "{made}");
        assert!(
            read(&folder.join("vocal.wav")) == sound,
            "another take's sound under this one's numbers"
        );
        let _ = std::fs::remove_file(&yours);
    }

    // Files that looked wrong when they were measured are the song's own all the same.
    let kept = read(&reference);
    let mut swapped: Value = serde_json::from_slice(&kept).expect("json");
    swapped["meta"]["wrong"] = "swapped".into();
    std::fs::write(&reference, swapped.to_string()).expect("written");
    let refused = ask(&song, json!({}));
    assert!(
        refused.status == 422 && refused.json()["kind"] == "swapped" && refused.json()["says"][0]["line"] == "new",
        "{}",
        error(&refused)
    );
    let insisted = ask(&song, json!({ "anyway": true })).json();
    let first = &insisted["says"][0];
    assert!(
        first["line"] == "swap" && first["text"].to_string().contains("the other singer"),
        "{insisted}"
    );
    assert!(now()["wrong"].is_null(), "whoever goes on with the files is told again");
    std::fs::write(&reference, kept).expect("written");

    // An older meek could leave the sound of one take, or its pack, beside the numbers of another.
    for (file, other) in [("vocal.wav", read(&folder.join("voice.wav"))), ("rig.bin", of_another)] {
        let path = folder.join(file);
        let own = read(&path);
        std::fs::write(&path, other).expect("another take's");
        let refused = ask(&song, json!({}));
        assert!(
            refused.status == 422 && error(&refused).contains("damaged"),
            "{file}: {}",
            error(&refused)
        );
        std::fs::write(&path, own).expect("its own again");
    }

    let inst = upload("inst");
    std::fs::copy(&whole, &inst).expect("another file with its name");
    let refused = ask(&song, json!({}));
    assert!(
        refused.status == 422 && error(&refused).contains("is not the one"),
        "{}",
        error(&refused)
    );
    std::fs::remove_file(&inst).expect("gone");
    let refused = ask(&song, json!({}));
    assert!(
        refused.status == 422 && error(&refused).contains("no longer at"),
        "{}",
        error(&refused)
    );
}
