use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use meek_core::compare::{House, Report, Status, analyse};
use meek_core::dsp::{Audio, FPS, HOP, shift};
use meek_core::features::{Profile, Track};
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
    content_range: Option<String>,
}

type Answer = Result<Reply, (u16, String)>;

fn bytes(status: u16, kind: &'static str, data: Vec<u8>) -> Reply {
    Reply {
        status,
        kind,
        len: data.len(),
        body: Box::new(std::io::Cursor::new(data)),
        content_range: None,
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
    store::song_dir(s).map_err(bad(400))?;
    Ok(s.to_string())
}

fn files_dir(name: &str) -> Result<PathBuf, String> {
    Ok(store::song_dir(name)?.join("files"))
}

/// Every upload for `role`, numbered in the order they arrived: `role.N.ext`, or `role.ext` from older versions.
fn uploads(name: &str, role: &str) -> Vec<(u64, PathBuf)> {
    let Ok(entries) = files_dir(name).and_then(|d| fs::read_dir(d).map_err(|e| e.to_string())) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|e| {
            let file = e.file_name().into_string().ok()?;
            let n = match file.split('.').collect::<Vec<_>>().as_slice() {
                [r, _] if *r == role => 0,
                [r, n, _] if *r == role => n.parse().ok()?,
                _ => return None,
            };
            Some((n, e.path()))
        })
        .collect()
}

fn newest(name: &str, role: &str) -> Option<PathBuf> {
    uploads(name, role).into_iter().max().map(|(_, p)| p)
}

fn same_file(a: &Path, b: &str) -> bool {
    fs::canonicalize(a).is_ok_and(|a| fs::canonicalize(b).is_ok_and(|b| a == b))
}

/// The files that the saved original and the saved check were measured from. Uploads never touch them.
/// `None` when a damaged file means there's no telling which those are.
fn in_use(name: &str) -> Option<Vec<String>> {
    let mut files = Vec::new();
    if store::song_dir(name).ok()?.join("reference.json").exists() {
        let meta = store::load_stored(name).ok()?.meta;
        files.extend([Some(meta.full), Some(meta.inst), meta.stem].into_iter().flatten());
    }
    files.extend(store::load_check(name).ok()?.map(|c| c.input));
    Some(files)
}

/// Removes the uploads for `role` that nothing was measured from, except `keep`.
fn tidy(name: &str, role: &str, keep: Option<&Path>) -> Result<(), (u16, String)> {
    let Some(used) = in_use(name) else { return Ok(()) };
    for (_, path) in uploads(name, role) {
        if Some(path.as_path()) != keep && !used.iter().any(|u| same_file(&path, u)) {
            fs::remove_file(path).map_err(|e| (500, e.to_string()))?;
        }
    }
    Ok(())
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

/// The report on a check. Saved numbers that don't fit together can panic the analysis; that's one damaged song.
fn report(name: &str, original: &Profile, check: &store::Check, house: Option<&House>, n: usize) -> Result<Report, String> {
    std::panic::catch_unwind(|| analyse(original, &check.profile, house, n, check.lag_ms, check.corr))
        .map_err(|_| format!("'{name}' is damaged: its saved numbers don't fit together. Measure the original again to replace it."))
}

fn songs() -> Answer {
    let (house, n) = store::house();
    let mut list = Vec::new();
    for (name, prof) in store::all_songs() {
        let (prof, check) = match prof {
            Ok(prof) => (Some(prof), store::load_check(&name)),
            Err(why) => (None, Err(why)),
        };
        let (check, mut damaged) = match check {
            Ok(check) => (check, None),
            Err(why) => (None, Some(why)),
        };
        let rep = prof
            .as_ref()
            .zip(check.as_ref())
            .and_then(|(p, c)| report(&name, p, c, house.as_ref(), n).map_err(|why| damaged = Some(why)).ok());
        list.push(json!({
            "name": name,
            "phrases": prof.map_or(0, |p| p.phrases.len()),
            "checked": check.as_ref().map(|c| c.time.clone()),
            "level": rep.as_ref().map(|r| r.level),
            "fixes": rep.as_ref().map(fixes),
            "damaged": damaged,
        }));
    }
    ok_json(&json!({ "songs": list, "house": n }))
}

/// A song that was never measured is missing (404); one whose files are damaged can't be used (422).
fn reference_of(name: &str) -> Result<(store::Stored, Track, Vec<f32>), (u16, String)> {
    store::load_reference(name).map_err(|e| {
        let measured = store::song_dir(name).is_ok_and(|d| d.join("reference.json").exists());
        (if measured { 422 } else { 404 }, e)
    })
}

fn detail(name: &str) -> Answer {
    let (stored, inst, ref_k) = reference_of(name)?;
    let (mut check, mut damaged) = match store::load_check(name) {
        Ok(check) => (check, None),
        Err(why) => (None, Some(why)),
    };
    let (house, n) = store::house();
    let report = check.as_ref().and_then(|c| {
        report(name, &stored.profile, c, house.as_ref(), n)
            .map_err(|why| damaged = Some(why))
            .ok()
    });
    if report.is_none() {
        check = None;
    }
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
        "damaged": damaged,
    }))
}

static MIXING: Mutex<()> = Mutex::new(());
static WORK: Mutex<()> = Mutex::new(());

// The locks guard no data, so one left behind by a crash is as good as new.
fn lock(m: &'static Mutex<()>) -> MutexGuard<'static, ()> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn work() -> MutexGuard<'static, ()> {
    lock(&WORK)
}

fn mixing() -> MutexGuard<'static, ()> {
    lock(&MIXING)
}

fn your_mix(name: &str) -> Result<PathBuf, String> {
    let check = store::load_check(name)?.ok_or("no check yet")?;
    if check.source == Source::Mix {
        return Ok(PathBuf::from(check.input));
    }
    let _guard = mixing();
    let out = store::song_dir(name)?.join("yours-mix.wav");
    let modified = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    if modified(&out) >= modified(&out.with_file_name("check.json")) && out.is_file() {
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
    store::replace::<_, String>(&out, |tmp| crate::save(&tmp.display().to_string(), &mixed))?;
    Ok(out)
}

enum Span {
    Whole,
    Part(u64, u64),
    PastTheEnd,
}

/// The bytes a `Range` header asks for. Anything that isn't one well-formed range gets the whole file.
fn span(range: Option<&str>, total: u64) -> Span {
    let Some((a, b)) = range.and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')) else {
        return Span::Whole;
    };
    let last = total.saturating_sub(1);
    if a.is_empty() {
        return match b.parse::<u64>() {
            Ok(n) if n == 0 || total == 0 => Span::PastTheEnd,
            Ok(n) => Span::Part(total.saturating_sub(n), last),
            Err(_) => Span::Whole,
        };
    }
    let Ok(start) = a.parse::<u64>() else { return Span::Whole };
    let end = match b.parse::<u64>() {
        Ok(end) if start <= end => end,
        Err(_) if b.is_empty() => last,
        _ => return Span::Whole,
    };
    if start >= total {
        Span::PastTheEnd
    } else {
        Span::Part(start, end.min(last))
    }
}

fn audio(name: &str, which: &str, range: Option<&str>) -> Answer {
    let path = match which {
        "original" | "inst" => {
            let (stored, _, _) = reference_of(name)?;
            PathBuf::from(if which == "original" { stored.meta.full } else { stored.meta.inst })
        }
        "yours" => your_mix(name).map_err(bad(404))?,
        _ => return Err((404, format!("no audio called '{which}'"))),
    };
    let mut file = File::open(&path).map_err(|e| (404, format!("{}: {e}", path.display())))?;
    let total = file.metadata().map_err(|e| (500, e.to_string()))?.len();
    let kind = kind_of(&path.display().to_string());
    match span(range, total) {
        Span::Part(start, end) => {
            file.seek(SeekFrom::Start(start)).map_err(|e| (500, e.to_string()))?;
            Ok(Reply {
                status: 206,
                kind,
                len: (end - start + 1) as usize,
                body: Box::new(file.take(end - start + 1)),
                content_range: Some(format!("bytes {start}-{end}/{total}")),
            })
        }
        Span::PastTheEnd => Ok(Reply {
            content_range: Some(format!("bytes */{total}")),
            ..bytes(416, kind, Vec::new())
        }),
        Span::Whole => Ok(Reply {
            status: 200,
            kind,
            len: total as usize,
            body: Box::new(file),
            content_range: None,
        }),
    }
}

const ROLES: [&str; 4] = ["full", "inst", "stem", "yours"];

fn upload(name: &str, role: &str, query: &str, length: Option<usize>, body: &mut dyn Read) -> Answer {
    if !ROLES.contains(&role) {
        return Err((404, format!("can't upload a '{role}' file")));
    }
    let ext = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("ext="))
        .map(str::to_ascii_lowercase)
        .filter(|e| (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or((400, "pass ?ext= with the file's extension".to_string()))?;
    let _guard = work();
    let dir = files_dir(name).map_err(bad(400))?;
    fs::create_dir_all(&dir).map_err(|e| (500, e.to_string()))?;
    let n = uploads(name, role).into_iter().map(|(n, _)| n).max().map_or(1, |n| n + 1);
    let path = dir.join(format!("{role}.{n}.{ext}"));
    let mut broke_off = false;
    let size = store::replace(&path, |tmp| {
        let size = File::create(tmp)
            .and_then(|mut file| std::io::copy(body, &mut file))
            .map_err(|e| format!("the upload failed: {e}"))?;
        match length {
            Some(length) if length as u64 != size => {
                broke_off = true;
                Err(format!("the upload broke off after {size} of {length} bytes"))
            }
            _ => Ok(size),
        }
    })
    .map_err(|e| (if broke_off { 400 } else { 500 }, e))?;
    tidy(name, role, Some(&path))?;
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
    newest(name, role)
        .map(|p| p.display().to_string())
        .ok_or((400, format!("upload the {role} file first")))
}

fn run_reference(name: &str, body: &mut dyn Read) -> Answer {
    let req: ReferenceBody = read_json(body)?;
    let _guard = work();
    let (full, inst) = (path_of(name, "full")?, path_of(name, "inst")?);
    // A stem belongs to the original it came with: a new original only takes one uploaded after it.
    let same_original = store::load_stored(name).is_ok_and(|s| same_file(Path::new(&full), &s.meta.full));
    let uploaded = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    let stem = newest(name, "stem")
        .filter(|s| same_original || uploaded(s) >= uploaded(Path::new(&full)))
        .map(|p| p.display().to_string());
    let marks = req.sections.filter(|s| !s.trim().is_empty());
    crate::reference(name, &full, &inst, stem.as_deref(), None, marks.as_deref()).map_err(bad(422))?;
    for role in ["full", "inst", "stem"] {
        tidy(name, role, None)?;
    }
    detail(name)
}

fn run_check(name: &str, body: &mut dyn Read) -> Answer {
    let req: CheckBody = read_json(body)?;
    let _guard = work();
    let input = path_of(name, "yours")?;
    let (vocal, mix) = match req.source {
        Source::Vocal => (Some(input.as_str()), None),
        Source::Mix => (None, Some(input.as_str())),
    };
    crate::check(name, vocal, mix, None).map_err(bad(422))?;
    tidy(name, "yours", None)?;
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
            b"The page isn't built into this binary. Run `cd ui && pnpm install && pnpm build`, then rebuild meek.".to_vec(),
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
        (Method::Put, ["api", "songs", name, "files", role]) => {
            let length = req.body_length();
            upload(&song_name(name)?, role, query, length, req.as_reader())
        }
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
    if let Some(range) = reply.content_range {
        headers.push(format!("Content-Range: {range}"));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_crash_while_holding_a_lock_does_not_block_the_next_request() {
        for take in [work, mixing] {
            let crashed = std::thread::spawn(move || {
                let _guard = take();
                panic!("crash while measuring");
            })
            .join();
            assert!(crashed.is_err());
            drop(take());
        }
    }
}
