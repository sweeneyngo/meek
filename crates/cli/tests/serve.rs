#[path = "../../core/tests/common/mod.rs"]
mod common;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::{Duration, Instant};

use common::{Rng, SONG, compress, eq, mix, reverb, scale, shaped_noise, synth_song};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::stats::{db, percentile};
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

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!("meek-serve-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("scratch dir");
    Scratch(dir)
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

    let part = server.send("GET", "/api/songs/Test%20song/audio/yours", &["Range: bytes=0-99"], b"");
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
fn a_damaged_reference_leaves_the_other_songs_working() {
    let dir = scratch("damaged");
    let (home, t) = (dir.join("home"), takes(&dir));
    for name in ["good", "bad"] {
        assert!(measure(&home, name, &t).0);
    }
    halve(&home.join("songs/bad/reference.json"));

    let (ok, text) = check_vocal(&home, "good", &t);
    assert!(ok, "{text}");
    let (ok, text) = meek(&home, &["baseline"]);
    assert!(ok && text.contains("good") && text.contains("'bad' is damaged"), "{text}");

    let server = Server::start(&home);
    let songs = server.get("/api/songs");
    assert_eq!(songs.status, 200, "{}", error(&songs));
    let songs = songs.json();
    assert_eq!(listed(&songs, "good")["damaged"], Value::Null);
    assert!(
        listed(&songs, "bad")["damaged"]
            .as_str()
            .is_some_and(|d| d.contains("reference.json"))
    );
    assert_eq!(server.get("/api/songs/good").status, 200);
    let bad = server.get("/api/songs/bad");
    assert!(bad.status == 422 && error(&bad).contains("'bad' is damaged"), "{}", error(&bad));

    let again = measured(&server, "bad", &[("full", &t.full), ("inst", &t.inst)]);
    assert_eq!(again.status, 200, "{}", error(&again));
}

#[test]
fn a_damaged_check_or_history_keeps_the_song_usable() {
    let dir = scratch("damaged-check");
    let (home, t) = (dir.join("home"), takes(&dir));
    assert!(measure(&home, "x", &t).0);
    assert!(check_vocal(&home, "x", &t).0);
    let song = home.join("songs/x");
    halve(&song.join("check.json"));
    halve(&song.join("checks.jsonl"));

    let server = Server::start(&home);
    let songs = server.get("/api/songs");
    assert_eq!(songs.status, 200, "{}", error(&songs));
    assert!(
        listed(&songs.json(), "x")["damaged"]
            .as_str()
            .is_some_and(|d| d.contains("check.json"))
    );
    let open = server.get("/api/songs/x");
    assert_eq!(open.status, 200, "{}", error(&open));
    assert_eq!(open.json()["report"], Value::Null);
    assert_eq!(open.json()["history"], Value::Array(Vec::new()));

    let fresh = checked(&server, "x", &t.vocal, "vocal");
    assert_eq!(fresh.status, 200, "{}", error(&fresh));
    assert_eq!(fresh.json()["history"].as_array().map(Vec::len), Some(1));
}

#[test]
fn a_song_whose_numbers_do_not_fit_together_leaves_the_list_working() {
    let dir = scratch("misshapen");
    let (home, t) = (dir.join("home"), takes(&dir));
    for name in ["good", "bad"] {
        assert!(measure(&home, name, &t).0);
        assert!(check_vocal(&home, name, &t).0);
    }
    let path = home.join("songs/bad/reference.json");
    let mut stored: Value = serde_json::from_slice(&std::fs::read(&path).expect("reference")).expect("json");
    stored["profile"]["tone"] = Value::Array(Vec::new());
    std::fs::write(&path, stored.to_string()).expect("edit");

    let server = Server::start(&home);
    let songs = server.get("/api/songs");
    assert_eq!(songs.status, 200, "{}", error(&songs));
    let songs = songs.json();
    assert_eq!(listed(&songs, "good")["damaged"], Value::Null);
    assert!(
        listed(&songs, "bad")["damaged"]
            .as_str()
            .is_some_and(|d| d.contains("'bad' is damaged"))
    );
    let bad = server.get("/api/songs/bad");
    assert_eq!(bad.status, 200, "{}", error(&bad));
    assert_eq!(bad.json()["report"], Value::Null);
    assert!(bad.json()["damaged"].as_str().is_some());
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
        assert!(listed(&songs, "hurt")["damaged"].as_str().is_some(), "{keep}");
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
        ("START:DASH!!", "START%3ADASH!!"),
        ("Hello, world?", "Hello%2C%20world%3F"),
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
    for (good, source) in [(&t.full, "mix"), (&t.vocal, "vocal")] {
        assert_eq!(checked(&server, "x", good, source).status, 200);
        let played = server.get("/api/songs/x/audio/yours").body;
        assert_eq!(checked(&server, "x", &junk, source).status, 422);
        let now = server.get("/api/songs/x/audio/yours");
        assert!(
            now.status == 200 && now.body == played,
            "{source}: the broken file replaced the good one"
        );
        assert_eq!(server.get("/api/songs/x").json()["audio"]["yours"]["available"], true);
    }
    assert_eq!(checked(&server, "x", &t.full, "mix").status, 200);
    assert!(server.get("/api/songs/x/audio/yours").body == std::fs::read(&t.full).expect("full"));
    let kept = std::fs::read_dir(home.join("songs/x/files")).expect("files").count();
    assert_eq!(kept, 3, "old uploads pile up");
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

fn breath(voice: &Audio) -> Audio {
    let noise = shaped_noise(&mut Rng::new(11), voice.len() as f64 / SR as f64, 0.3, 0.2);
    let win = SR / 100;
    let mut level = 0.0f32;
    let envelope: Vec<f32> = voice.0[0]
        .iter()
        .map(|v| {
            level += (v.abs() - level) / win as f32;
            level
        })
        .collect();
    Audio(std::array::from_fn(|_| {
        noise.0[0].iter().zip(&envelope).map(|(n, e)| n * e).collect()
    }))
}

#[test]
#[ignore = "writes the hosted page's demo song into MEEK_DEMO_OUT; run by scripts/demo.sh"]
fn write_the_demo_song() {
    let out = PathBuf::from(std::env::var("MEEK_DEMO_OUT").expect("MEEK_DEMO_OUT"));
    std::fs::create_dir_all(&out).expect("demo dir");
    let dir = scratch("demo");
    let (inst, tone, _) = synth_song(75.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let power: Vec<f64> = dry.0[0].iter().map(|&s| f64::from(s) * f64::from(s)).collect();
    let bands = [
        Band {
            kind: Kind::Bell,
            freq: 400.0,
            gain: -3.0,
            bw: 1.0,
        },
        Band {
            kind: Kind::HighShelf,
            freq: 8000.0,
            gain: 3.0,
            bw: 1.0,
        },
    ];
    let original = reverb(
        &compress(&eq(&dry, &bands), db(percentile(&power, 99.5)) - 12.0, 4.0),
        1.4,
        -12.0,
        1,
        -4.0,
    );
    let (full, off, yours) = (dir.join("full.wav"), dir.join("inst.wav"), dir.join("yours.wav"));
    wav(&full, &mix(&inst, &original));
    wav(&off, &inst);
    wav(&yours, &scale(&dry, 2.5));
    let server = Server::start(&dir.join("home"));
    assert_eq!(server.put_file("/api/songs/Demo%20song/files/full?ext=wav", &full).status, 200);
    assert_eq!(server.put_file("/api/songs/Demo%20song/files/inst?ext=wav", &off).status, 200);
    let made = server.post(
        "/api/songs/Demo%20song/reference",
        r#"{"sections":"0:00 Verse, 0:26 Chorus, 0:51 Verse 2"}"#,
    );
    assert_eq!(made.status, 200, "{}", String::from_utf8_lossy(&made.body));
    assert_eq!(server.put_file("/api/songs/Demo%20song/files/yours?ext=wav", &yours).status, 200);
    let checked = server.post("/api/songs/Demo%20song/check", r#"{"source":"vocal"}"#);
    assert_eq!(checked.status, 200, "{}", String::from_utf8_lossy(&checked.body));
    let mut song = checked.json();
    song["check"]["input"] = Value::from("demo-vocal.wav");
    assert!(song["report"]["dynamics"][0]["status"] == "fix");
    std::fs::write(out.join("song.json"), song.to_string()).expect("song.json");
    std::fs::write(out.join("songs.json"), server.get("/api/songs").body).expect("songs.json");
    for which in ["original", "yours", "inst"] {
        let audio = server.get(&format!("/api/songs/Demo%20song/audio/{which}"));
        assert_eq!(audio.status, 200, "{which}");
        std::fs::write(out.join(format!("{which}.wav")), audio.body).expect("demo audio");
    }
}
