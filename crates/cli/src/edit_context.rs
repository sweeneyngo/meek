//! Evidence beside a fader reading. Only compare what the snapshot observes.
use meek_core::prepare::{Ride, Source, phrases, phrases::Level};
use serde_json::{Value, json};

pub(super) fn corners(r: &Ride) -> [(usize, f64); 4] {
    let ramp = r.ramp();
    [(r.start, 0.), (r.start + ramp, r.gain_db), (r.end - ramp, r.gain_db), (r.end, 0.)]
}

pub(super) fn points(track: &Value) -> Option<Vec<(usize, f64, u64)>> {
    let mut points = Vec::new();
    let mut previous = 0;
    for point in track["points"].as_array()? {
        let [time, gain, shape] = point.as_array()?.as_slice() else {
            return None;
        };
        let time = usize::try_from(time.as_u64()?).ok()?;
        let shape = shape.as_u64()?;
        if time < previous || shape > 5 {
            return None;
        }
        previous = time;
        points.push((time, gain.as_f64()?, shape));
    }
    Some(points)
}

fn envelope(track: &Value, rides: &[Ride]) -> Option<bool> {
    let active = track["active"].as_bool()?;
    // No envelope and REAPER's empty inactive envelope are both defaults.
    // A planned ride also has the initial unity point from open.lua.
    let mut expected = (!rides.is_empty())
        .then_some((0, 0.))
        .into_iter()
        .chain(rides.iter().flat_map(corners));
    let mut same = rides.is_empty() || active;
    for (time, gain, shape) in points(track)? {
        same &= expected
            .next()
            .is_some_and(|(sample, db)| time == sample && super::same_db(gain, db) && shape == 0);
    }
    Some(same && expected.next().is_none())
}

// A non-static reading alone could be playback, mute or solo. A static
// reading is inconsistent with a non-default post-FX Volume envelope.
fn post_volume_default(track: &Value) -> Option<bool> {
    let present = track["post_fx_volume"].as_bool()?;
    let fixed = track["static_fader"].as_bool()?;
    if present && fixed {
        return None;
    }
    Some(!present)
}

// Legacy snapshots can omit plugins with unreadable GUIDs. Their empty
// arrays alone cannot establish that a track had no inserts.
fn count(track: &Value) -> Option<usize> {
    let n = usize::try_from(track["fx_count"].as_u64()?).ok()?;
    (track["fx"].as_array()?.len() <= n).then_some(n)
}

fn instrumental_fx(track: &Value) -> Option<bool> {
    if track.get("fx_count").is_none()
        && track["fx"]
            .as_array()?
            .iter()
            .any(|fx| fx["id"].is_string() && fx["enabled"].is_boolean())
    {
        return Some(false);
    }
    Some(count(track)? == 0)
}

fn vocal_return_fx(snapshot: &Value, report: &Value) -> Option<bool> {
    let n = count(&snapshot["vocal"])?;
    let slots = snapshot["native"].as_array()?;
    let stages = match snapshot["variant"].as_str()? {
        "Meek" if report == "unplanned" => &[][..],
        variant @ ("Foundation" | "Space") if report["variant"] == variant => report["stages"].as_array()?.as_slice(),
        _ => return None,
    };
    // Snapshot.lua enumerates every top-level slot, including effects with
    // unknown names. Check identity and planned settings via readback.rs.
    let mut counts = [0usize; 3];
    for slot in slots {
        let track = match slot["track"].as_str()? {
            "Vocal" => 0,
            "Vocal Room" => 1,
            "Vocal Echo" => 2,
            _ => return None,
        };
        if slot["slot"] != counts[track] {
            return None;
        }
        counts[track] += 1;
    }
    if counts[0] != n {
        return None;
    }
    if slots.len() != stages.len()
        || stages
            .iter()
            .any(|fx| matches!(fx["status"].as_str(), Some("adjusted" | "bypassed")))
    {
        return Some(false);
    }
    stages.iter().all(|fx| fx["status"] == "confirmed").then_some(true)
}

// Keep only known numeric controls and flags. A partial or legacy record
// cannot show that the item and take were left alone.
fn media_changes(data: &Value) -> Option<Value> {
    let mut edits = json!({});
    for key in ["item_gain", "take_gain", "track_pan", "take_pan"] {
        let v = data[key].as_f64()?;
        let pan = key.ends_with("_pan");
        if (pan && v.abs() > 1.) || (key == "item_gain" && v < 0.) {
            return None;
        }
        // A saved RPP can round linear gain to six decimal places.
        let original = if pan { 0. } else { 1. };
        if (v - original).abs() > 1e-6 {
            edits[key] = data[key].clone();
        }
    }
    for key in ["item_muted", "pan_automation"] {
        if data[key].as_bool()? {
            edits[key] = json!(true);
        }
    }
    for key in ["take_envelopes", "take_fx"] {
        let count = data[key].as_u64()?;
        if count != 0 {
            edits[key] = json!(count);
        }
    }
    Some(edits)
}

fn media(track: &Value) -> Value {
    let Some(changes) = media_changes(&track["media"]) else {
        return json!({"status":"unknown","changes":null});
    };
    let status = if changes == json!({}) { "matched" } else { "changed" };
    json!({"status":status,"changes":changes})
}

// The planned envelope is the only one that belongs on the clip. Any other state of it is an edit.
fn vocal_media(track: &Value, levels: Option<&str>) -> Value {
    let Some(levels) = levels else { return media(track) };
    let mut track = track.clone();
    if levels != "removed" && track["media"]["take_envelopes"] == 1 {
        track["media"]["take_envelopes"] = json!(0);
    }
    let mut result = media(&track);
    if levels == "unknown" {
        result = json!({"status":"unknown","changes":null});
    } else if levels != "kept" && result["changes"].is_object() {
        result["status"] = json!("changed");
        result["changes"]["phrase_levels"] = json!(levels);
    }
    result
}

fn media_text(media: &Value) -> String {
    let Some(edits) = media["changes"].as_object() else {
        return "unknown".into();
    };
    if edits.is_empty() {
        return "matched".into();
    }
    let mut details = Vec::new();
    for (key, value) in edits {
        let label = key.replace('_', " ");
        let detail = match key.as_str() {
            "item_gain" | "take_gain" => {
                let gain = value.as_f64().unwrap();
                if gain == 0. {
                    format!("{label} silent")
                } else {
                    let sign = if gain < 0. { " (inverted)" } else { "" };
                    format!("{label} {:+.2} dB{sign}", 20. * gain.abs().log10())
                }
            }
            "track_pan" | "take_pan" => format!("{label} {:+.1}%", 100. * value.as_f64().unwrap()),
            "take_fx" => format!("take FX {value}"),
            "take_envelopes" => format!("{label} {value}"),
            "phrase_levels" => format!("{label} {}", value.as_str().unwrap_or("unknown")),
            _ => label,
        };
        details.push(detail);
    }
    format!("changed ({})", details.join(", "))
}

fn status(matched: Option<bool>) -> &'static str {
    match matched {
        Some(true) => "matched",
        Some(false) => "changed",
        None => "unknown",
    }
}

// Start and offset can be negative. Compare seconds within half a native
// sample, independently of the 48 kHz project clock and of the other controls.
pub(super) fn placement(source: &Source, track: &Value) -> Value {
    let data = &track["placement"];
    let seconds = |key: &str, frames: usize| {
        let value = data[key].as_f64()?;
        if key == "length_s" && value <= 0. {
            return None;
        }
        Some((value * source.rate as f64 - frames as f64).abs() < 0.5)
    };
    let rate = data["playrate"].as_f64().filter(|x| *x > 0.);
    json!({
        "position":status(seconds("position_s", 0)),
        "length":status(seconds("length_s", source.frames)),
        "offset":status(seconds("offset_s", 0)),
        "playrate":status(rate.map(|x| (x - 1.).abs() < 1e-9)),
        "source_path":status(data["source_path_matches"].as_bool())
    })
}

pub(super) fn placement_text(role: &str, data: &Value) -> String {
    let state = |key: &str| data[key].as_str().unwrap_or("unknown");
    format!(
        "{role} item | position {} | length {} | offset {} | playback rate {} | source path {}",
        state("position"),
        state("length"),
        state("offset"),
        state("playrate"),
        state("source_path")
    )
}

/// The clip envelope against the planned phrase levels.
fn clip(levels: &[Level], track: &Value) -> &'static str {
    let expected = phrases::points(levels);
    let read = &track["clip"];
    if read["points"].as_array().is_some_and(Vec::is_empty) {
        return "removed";
    }
    match (points(read), read["active"].as_bool()) {
        (Some(_), Some(false)) => "bypassed",
        (Some(found), Some(true)) => {
            let same = |(f, e): (&(usize, f64, u64), &(usize, f64))| f.0 == e.0 && super::same_db(f.1, e.1) && f.2 == 0;
            if found.len() == expected.len() && found.iter().zip(&expected).all(same) {
                "kept"
            } else {
                "adjusted"
            }
        }
        _ => "unknown",
    }
}

pub(super) fn compare(rides: &[Ride], phrase_levels: &[Level], snapshot: &Value, fx: &Value) -> Value {
    let levels = (!phrase_levels.is_empty()).then(|| clip(phrase_levels, &snapshot["vocal"]));
    let mut result = json!({
        "vocal_pre_fx":status(envelope(&snapshot["vocal"], rides)),
        "instrumental_pre_fx":status(envelope(&snapshot["instrumental"], &[])),
        "vocal_post_fx":status(post_volume_default(&snapshot["vocal"])),
        "instrumental_post_fx":status(post_volume_default(&snapshot["instrumental"])),
        "vocal_return_fx":status(vocal_return_fx(snapshot, fx)),
        "instrumental_fx":status(instrumental_fx(&snapshot["instrumental"])),
        "vocal_media":vocal_media(&snapshot["vocal"], levels),
        "instrumental_media":media(&snapshot["instrumental"]),
    });
    if let Some(status) = levels {
        result["phrase_levels"] = json!(status);
    }
    result
}

pub(super) fn text(context: &Value) -> String {
    let state = |key: &str| context[key].as_str().unwrap_or("unknown");
    let phrases = context["phrase_levels"]
        .as_str()
        .map_or(String::new(), |s| format!("Phrase levels on the vocal clip | {s}\n"));
    format!(
        "{phrases}Other edits | vocal pre-FX {} | backing pre-FX {} | vocal and return FX {} | backing FX {}\n\
         Post-FX Volume envelope | vocal {} | backing {}\nVocal media {} | Backing media {}",
        state("vocal_pre_fx"),
        state("instrumental_pre_fx"),
        state("vocal_return_fx"),
        state("instrumental_fx"),
        state("vocal_post_fx"),
        state("instrumental_post_fx"),
        media_text(&context["vocal_media"]),
        media_text(&context["instrumental_media"])
    )
}
