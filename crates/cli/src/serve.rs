use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use meek_core::compare::{Report, Status, analyse};
use meek_core::dsp::{Audio, FPS, HOP, shift};
use serde::Deserialize;
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::store::{self, ENVELOPE_FPS, Source};

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

type Body = Box<dyn Read + Send>;

struct Reply {
    status: u16,
    kind: &'static str,
    body: Body,
    len: usize,
    range: Option<(u64, u64, u64)>,
}

type Answer = Result<Reply, (u16, String)>;

fn bytes(status: u16, kind: &'static str, data: Vec<u8>) -> Reply {
    Reply {
        status,
        kind,
        len: data.len(),
        body: Box::new(std::io::Cursor::new(data)),
        range: None,
    }
}

fn ok_json(v: &Value) -> Answer {
    Ok(bytes(200, "application/json", v.to_string().into_bytes()))
}

fn bad(status: u16) -> impl Fn(String) -> (u16, String) {
    move |e| (status, e)
}

fn kind_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "json" => "application/json",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "m4a" | "aac" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

fn decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                out.push(u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn song_name(s: &str) -> Result<String, (u16, String)> {
    let fine = !s.is_empty()
        && s.chars().count() <= 64
        && !s.starts_with('.')
        && s.chars().all(|c| c.is_alphanumeric() || " -_.()'!&".contains(c));
    if fine {
        Ok(s.to_string())
    } else {
        Err((
            400,
            format!("'{s}' isn't a usable song name: letters, digits, spaces and - _ . ( ) ' ! &, up to 64"),
        ))
    }
}

fn files_dir(name: &str) -> PathBuf {
    store::song_dir(name).join("files")
}

fn find_file(name: &str, role: &str) -> Option<PathBuf> {
    fs::read_dir(files_dir(name))
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_stem().is_some_and(|s| s == role))
}

fn exists(path: &str) -> bool {
    Path::new(path).is_file()
}

fn fixes(rep: &Report) -> usize {
    let rows = rep.dynamics.iter().chain(&rep.space).map(|r| r.status);
    let sections = rep.sections.iter().map(|s| s.status);
    rows.chain(sections).chain([rep.delay.status]).filter(|s| *s == Status::Fix).count()
        + rep.tone.fit.as_ref().map_or(0, |f| f.bands.len())
        + rep.rides.len()
}

fn songs() -> Answer {
    let (house, n) = store::house().map_err(bad(500))?;
    let mut list = Vec::new();
    for (name, prof, _) in store::all_songs().map_err(bad(500))? {
        let check = store::load_check(&name).map_err(bad(500))?;
        let rep = check
            .as_ref()
            .map(|c| analyse(&prof, &c.profile, house.as_ref(), n, c.lag_ms, c.corr));
        list.push(json!({
            "name": name,
            "phrases": prof.phrases.len(),
            "checked": check.as_ref().map(|c| c.time.clone()),
            "level": rep.as_ref().map(|r| r.level),
            "fixes": rep.as_ref().map(fixes),
        }));
    }
    ok_json(&json!({ "songs": list, "house": n }))
}

fn detail(name: &str) -> Answer {
    let (stored, inst, ref_k) = store::load_reference(name).map_err(bad(404))?;
    let check = store::load_check(name).map_err(bad(500))?;
    let (house, n) = store::house().map_err(bad(500))?;
    let report = check
        .as_ref()
        .map(|c| analyse(&stored.profile, &c.profile, house.as_ref(), n, c.lag_ms, c.corr));
    let meta = &stored.meta;
    let yours_offset = check
        .as_ref()
        .map_or(0.0, |c| if c.source == Source::Mix { -c.lag_ms / 1000.0 } else { 0.0 });
    ok_json(&json!({
        "name": name,
        "duration": inst.k.len() as f64 / FPS,
        "tempo": stored.profile.tempo,
        "sections": stored.profile.sections,
        "phrases": stored.profile.phrases,
        "envelope": {
            "fps": ENVELOPE_FPS,
            "orig": store::envelope(&ref_k),
            "yours": check.as_ref().map(|c| &c.envelope),
        },
        "audio": {
            "original": { "available": exists(&meta.full), "offset": -meta.lag_ms / 1000.0 },
            "inst": { "available": exists(&meta.inst), "offset": 0.0 },
            "yours": {
                "available": check.as_ref().is_some_and(|c| exists(&c.input) && exists(&meta.inst)),
                "offset": yours_offset,
            },
        },
        "check": check.as_ref().map(|c| json!({
            "time": c.time, "input": c.input, "source": c.source, "lag_ms": c.lag_ms, "corr": c.corr,
        })),
        "report": report,
        "history": store::history(name).map_err(bad(500))?,
    }))
}

static MIXING: Mutex<()> = Mutex::new(());
static WORK: Mutex<()> = Mutex::new(());

fn work() -> Result<std::sync::MutexGuard<'static, ()>, (u16, String)> {
    WORK.lock().map_err(|e| (500, e.to_string()))
}

fn your_mix(name: &str) -> Result<PathBuf, String> {
    let check = store::load_check(name)?.ok_or("no check yet")?;
    if check.source == Source::Mix {
        return Ok(PathBuf::from(check.input));
    }
    let _guard = MIXING.lock().map_err(|e| e.to_string())?;
    let out = store::song_dir(name).join("yours-mix.wav");
    let modified = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    if modified(&out) >= modified(&store::song_dir(name).join("check.json")) && out.is_file() {
        return Ok(out);
    }
    let (stored, inst_track, _) = store::load_reference(name)?;
    let inst = crate::load(&stored.meta.inst)?;
    let lag = (check.lag_ms / 1000.0 * meek_core::dsp::SR as f64).round() as isize;
    let vocal = shift(&crate::load(&check.input)?, lag, HOP * (inst_track.k.len() - 1))?;
    let mixed = Audio(std::array::from_fn(|c| {
        inst.0[c]
            .iter()
            .enumerate()
            .map(|(i, x)| x + vocal.0[c].get(i).copied().unwrap_or(0.0))
            .collect()
    }));
    crate::save(&out.display().to_string(), &mixed)?;
    Ok(out)
}

fn audio(name: &str, which: &str, range: Option<&str>) -> Answer {
    let path = match which {
        "original" | "inst" => {
            let (stored, _, _) = store::load_reference(name).map_err(bad(404))?;
            PathBuf::from(if which == "original" { stored.meta.full } else { stored.meta.inst })
        }
        "yours" => your_mix(name).map_err(bad(404))?,
        _ => return Err((404, format!("no audio called '{which}'"))),
    };
    let mut file = File::open(&path).map_err(|e| (404, format!("{}: {e}", path.display())))?;
    let total = file.metadata().map_err(|e| (500, e.to_string()))?.len();
    let span = range
        .and_then(|r| r.strip_prefix("bytes="))
        .and_then(|r| r.split_once('-'))
        .and_then(|(a, b)| {
            let start: u64 = a.parse().ok()?;
            let end: u64 = if b.is_empty() { total.saturating_sub(1) } else { b.parse().ok()? };
            (start <= end && end < total).then_some((start, end))
        });
    let kind = kind_of(&path.display().to_string());
    match span {
        Some((start, end)) => {
            file.seek(SeekFrom::Start(start)).map_err(|e| (500, e.to_string()))?;
            Ok(Reply {
                status: 206,
                kind,
                len: (end - start + 1) as usize,
                body: Box::new(file.take(end - start + 1)),
                range: Some((start, end, total)),
            })
        }
        None => Ok(Reply {
            status: 200,
            kind,
            len: total as usize,
            body: Box::new(file),
            range: None,
        }),
    }
}

const ROLES: [&str; 4] = ["full", "inst", "stem", "yours"];

fn upload(name: &str, role: &str, query: &str, body: &mut dyn Read) -> Answer {
    if !ROLES.contains(&role) {
        return Err((404, format!("can't upload a '{role}' file")));
    }
    let ext = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("ext="))
        .map(str::to_ascii_lowercase)
        .filter(|e| (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or((400, "pass ?ext= with the file's extension".to_string()))?;
    let _guard = work()?;
    let dir = files_dir(name);
    fs::create_dir_all(&dir).map_err(|e| (500, e.to_string()))?;
    while let Some(old) = find_file(name, role) {
        fs::remove_file(old).map_err(|e| (500, e.to_string()))?;
    }
    let path = dir.join(format!("{role}.{ext}"));
    let mut file = File::create(&path).map_err(|e| (500, e.to_string()))?;
    let size = std::io::copy(body, &mut file).map_err(|e| (500, e.to_string()))?;
    ok_json(&json!({ "role": role, "bytes": size }))
}

#[derive(Deserialize)]
struct ReferenceBody {
    sections: Option<String>,
}

#[derive(Deserialize)]
struct CheckBody {
    source: Source,
}

fn read_json<T: for<'de> Deserialize<'de>>(body: &mut dyn Read) -> Result<T, (u16, String)> {
    let mut text = String::new();
    body.take(1 << 16).read_to_string(&mut text).map_err(|e| (400, e.to_string()))?;
    serde_json::from_str(&text).map_err(|e| (400, e.to_string()))
}

fn path_of(name: &str, role: &str) -> Result<String, (u16, String)> {
    find_file(name, role)
        .map(|p| p.display().to_string())
        .ok_or((400, format!("upload the {role} file first")))
}

fn run_reference(name: &str, body: &mut dyn Read) -> Answer {
    let req: ReferenceBody = read_json(body)?;
    let _guard = work()?;
    let (full, inst) = (path_of(name, "full")?, path_of(name, "inst")?);
    let stem = find_file(name, "stem").map(|p| p.display().to_string());
    let marks = req.sections.filter(|s| !s.trim().is_empty());
    crate::reference(name, &full, &inst, stem.as_deref(), None, marks.as_deref()).map_err(bad(422))?;
    detail(name)
}

fn run_check(name: &str, body: &mut dyn Read) -> Answer {
    let req: CheckBody = read_json(body)?;
    let _guard = work()?;
    let input = path_of(name, "yours")?;
    let (vocal, mix) = match req.source {
        Source::Vocal => (Some(input.as_str()), None),
        Source::Mix => (None, Some(input.as_str())),
    };
    crate::check(name, vocal, mix, None).map_err(bad(422))?;
    detail(name)
}

fn asset(path: &str) -> Answer {
    let want = path.trim_start_matches('/');
    let found = ASSETS
        .iter()
        .find(|(p, _)| *p == want)
        .or_else(|| ASSETS.iter().find(|(p, _)| *p == "index.html"));
    match found {
        Some((p, data)) => Ok(bytes(200, kind_of(p), data.to_vec())),
        None => Ok(bytes(
            200,
            "text/plain; charset=utf-8",
            b"The page isn't built into this binary. Run `pnpm -C ui install && pnpm -C ui build`, then rebuild meek.".to_vec(),
        )),
    }
}

fn header<'r>(req: &'r Request, name: &'static str) -> Option<&'r str> {
    req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

fn route(req: &mut Request, port: u16) -> Answer {
    let local = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !header(req, "Host").is_some_and(|h| local.iter().any(|l| l == h)) {
        return Err((403, "meek only answers on 127.0.0.1".into()));
    }
    let method = req.method().clone();
    if method != Method::Get && !header(req, "Origin").is_none_or(|o| local.iter().any(|l| o == format!("http://{l}"))) {
        return Err((403, "cross-site request refused".into()));
    }
    let url = req.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let parts: Vec<String> = path
        .split('/')
        .filter(|s| !s.is_empty())
        .map(decode)
        .collect::<Option<_>>()
        .ok_or((400, "bad URL".to_string()))?;
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    let range = header(req, "Range").map(str::to_string);
    match (&method, parts.as_slice()) {
        (Method::Get, ["api", "songs"]) => songs(),
        (Method::Get, ["api", "songs", name]) => detail(&song_name(name)?),
        (Method::Get, ["api", "songs", name, "audio", which]) => audio(&song_name(name)?, which, range.as_deref()),
        (Method::Put, ["api", "songs", name, "files", role]) => upload(&song_name(name)?, role, query, req.as_reader()),
        (Method::Post, ["api", "songs", name, "reference"]) => run_reference(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "check"]) => run_check(&song_name(name)?, req.as_reader()),
        (_, ["api", ..]) => Err((404, format!("no route for {method} {path}"))),
        (Method::Get, _) => asset(path),
        _ => Err((405, format!("{method} isn't allowed here"))),
    }
}

fn respond(mut req: Request, port: u16) {
    let reply = route(&mut req, port)
        .unwrap_or_else(|(status, error)| bytes(status, "application/json", json!({ "error": error }).to_string().into_bytes()));
    let mut headers = vec![
        format!("Content-Type: {}", reply.kind),
        "Accept-Ranges: bytes".to_string(),
        "Cache-Control: no-store".to_string(),
    ];
    if let Some((a, b, total)) = reply.range {
        headers.push(format!("Content-Range: bytes {a}-{b}/{total}"));
    }
    let headers: Vec<Header> = headers.iter().filter_map(|h| h.parse().ok()).collect();
    let response = Response::new(StatusCode(reply.status), headers, reply.body, Some(reply.len), None);
    let _ = req.respond(response);
}

pub fn run(port: u16) -> Result<String, String> {
    let server = Server::http(("127.0.0.1", port)).map_err(|e| format!("can't listen on 127.0.0.1:{port}: {e}"))?;
    println!("meek is open at http://127.0.0.1:{port}  (Ctrl-C to stop)");
    for req in server.incoming_requests() {
        std::thread::spawn(move || respond(req, port));
    }
    Ok(String::new())
}
