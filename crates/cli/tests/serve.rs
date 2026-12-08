#[path = "../../core/tests/common/mod.rs"]
mod common;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::{Duration, Instant};

use common::{SONG, mix, scale};
use meek_core::dsp::{Audio, SR};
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
    assert_eq!(server.get("/api/songs/.hidden").status, 400);
    assert_eq!(server.get("/api/songs/missing").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/secret?ext=wav", &[], b"x").status, 404);
    assert_eq!(server.send("PUT", "/api/songs/x/files/full?ext=../../x", &[], b"x").status, 400);
    assert_eq!(server.post("/api/songs/x/check", r#"{"source":"vocal"}"#).status, 400);
    assert_eq!(server.get("/").status, 200);
}
