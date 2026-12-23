#[path = "../../core/tests/common/mod.rs"]
mod common;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::{Duration, Instant};

use common::{SONG, compress, delay, eq, mix, reverb, scale, synth_song};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::mixer::{Rig, Settings};
use serde_json::Value;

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
        let port = TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .expect("free port")
            .port();
        let child = Command::new(env!("CARGO_BIN_EXE_meek"))
            .args(["serve", "--port", &port.to_string()])
            .env("MEEK_HOME", home)
            .spawn()
            .expect("start meek serve");
        let deadline = Instant::now() + Duration::from_secs(10);
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            assert!(Instant::now() < deadline, "meek serve didn't start");
            std::thread::sleep(Duration::from_millis(50));
        }
        Server { child, port }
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

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("meek-serve-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("scratch dir");
    dir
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
    assert_eq!(server.put_file("/api/songs/Test%20song/files/full?ext=wav", &full).status, 200);
    assert_eq!(server.put_file("/api/songs/Test%20song/files/inst?ext=wav", &inst).status, 200);
    let made = server.post("/api/songs/Test%20song/reference", r#"{"sections":"0:00 Verse, 0:20 Chorus"}"#);
    assert_eq!(made.status, 200, "{}", String::from_utf8_lossy(&made.body));
    let song = made.json();
    assert_eq!(song["report"], Value::Null);
    assert_eq!(song["sections"][1][2], "Chorus");
    assert!(song["phrases"].as_array().is_some_and(|p| p.len() >= 5));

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
    let said = |reply: &Reply| (reply.status, reply.json()["error"].as_str().unwrap_or_default().to_string());

    server.put_file("/api/songs/T/files/full?ext=wav", &full);
    server.put_file("/api/songs/T/files/inst?ext=wav", &text);
    let made = server.post("/api/songs/T/reference", "{}");
    assert_eq!(said(&made), (422, "The off-vocal can't be read. Is it a sound file?".to_string()));

    server.put_file("/api/songs/T/files/inst?ext=wav", &off);
    assert_eq!(server.post("/api/songs/T/reference", "{}").status, 200);
    server.put_file("/api/songs/T/files/yours?ext=wav", &text);
    let checked = server.post("/api/songs/T/check", r#"{"source":"vocal"}"#);
    assert_eq!(said(&checked), (422, "Your render can't be read. Is it a sound file?".to_string()));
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
    assert_eq!(server.get("/api/songs/.hidden").status, 400);
    assert_eq!(server.get("/api/songs/missing").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/secret?ext=wav", &[], b"x").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/full?ext=../../x", &[], b"x").status, 400);
    assert_eq!(server.post("/api/songs/x/check", r#"{"source":"vocal"}"#).status, 400);
    assert_eq!(server.get("/").status, 200);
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
