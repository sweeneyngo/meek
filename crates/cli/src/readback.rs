//! Compare only the controls AA actually specified for the saved project variant.
use serde_json::{Value, json};
use std::path::Path;

pub(super) fn compare(bundle: &Path, manifest: &Value, snapshot: &Value) -> Value {
    match snapshot["variant"].as_str() {
        Some("Meek") => json!("unplanned"),
        Some(variant @ ("Foundation" | "Space")) => verified(bundle, manifest, snapshot, variant).unwrap_or_else(|| json!("unavailable")),
        _ => json!("unavailable"),
    }
}

fn verified(bundle: &Path, manifest: &Value, snapshot: &Value, variant: &str) -> Option<Value> {
    let path = bundle.join("report.json");
    let digest = manifest["report_sha256"].as_str()?;
    if !path.symlink_metadata().ok()?.is_file() || super::hash(&path).ok()? != digest {
        return None;
    }
    let report = super::read(&path).ok()?;
    if report["ok"] != true || !manifest["run"].is_string() || report["run"] != manifest["run"] || snapshot["run"] != manifest["run"] {
        return None;
    }
    let inserts = report["foundation"]["stages"].as_array()?;
    let mut stages = Vec::new();
    for (slot, spec) in inserts.iter().enumerate() {
        let role = spec["role"].as_str()?;
        stages.push(stage(snapshot, spec, "Vocal", slot, role, None)?);
    }
    if variant == "Space" {
        let space = &report["space"];
        let returns = space["returns"].as_array()?;
        if space["entry"] != "Open Space.lua" || returns.is_empty() || space["mode"] != "post_fader" || space["wet_only"] != true {
            return None;
        }
        for (i, spec) in returns.iter().enumerate() {
            let (track, role) = match (i, spec["effect"].as_str()?) {
                (0, "ReaVerbate") => ("Vocal Room", "room"),
                (1, "ReaDelay") => ("Vocal Echo", "echo"),
                _ => return None,
            };
            stages.push(stage(snapshot, spec, track, 0, role, Some(spec["send_db"].as_f64()?))?);
        }
    } else if report["foundation"]["entry"] != "Open Foundation.lua" || inserts.is_empty() {
        return None;
    }
    Some(json!({"variant":variant,"stages":stages}))
}

// Only a plain, unscaled envelope without automation items is emitted by Snapshot.lua.
// Do not copy arbitrarily long point lists into the retained report.
fn wet_check(planned: &Value, actual: Option<&Value>) -> Option<(bool, usize)> {
    const LIMIT: usize = 32769;
    let expected = planned.as_array()?;
    let env = actual?.get("wet_envelope")?;
    let points = env["points"].as_array()?;
    if !(5..=LIMIT).contains(&expected.len()) || expected.len() % 4 != 1 || points.len() > LIMIT {
        return None;
    }
    let mut same = env["active"].as_bool()? && points.len() == expected.len();
    let mut previous = None;
    for point in expected {
        let [time, value] = point.as_array()?.as_slice() else { return None };
        let (time, value) = (time.as_u64()?, value.as_f64()?);
        if !(0.0..=1.0).contains(&value) || previous.map_or(time != 0 || value != 0., |last| time <= last) {
            return None;
        }
        previous = Some(time);
    }
    for (i, point) in points.iter().enumerate() {
        let [time, value, shape] = point.as_array()?.as_slice() else {
            return None;
        };
        let (time, value, shape) = (time.as_f64()?, value.as_f64()?, shape.as_u64()?);
        if !(0.0..=1.0).contains(&value) || shape > 5 {
            return None;
        }
        if let Some(target) = expected.get(i) {
            same &= shape == 0 && (time - target[0].as_f64()?).abs() <= 0.5 && (value - target[1].as_f64()?).abs() <= 1e-5 + f64::EPSILON;
        }
    }
    Some((same, points.len()))
}

fn unavailable_reason(snapshot: &Value, track: &str, slot: usize, effect: &str, candidate: Option<&Value>) -> Option<&'static str> {
    // Do not explain a missing, shifted or ambiguous slot from a partial list.
    let mut counts = [0usize; 3];
    for fx in snapshot["native"].as_array()? {
        let i = match fx["track"].as_str()? {
            "Vocal" => 0,
            "Vocal Room" if snapshot["variant"] == "Space" => 1,
            "Vocal Echo" if snapshot["variant"] == "Space" => 2,
            _ => return None,
        };
        if fx["slot"] != counts[i] {
            return None;
        }
        counts[i] += 1;
    }
    let vocal = &snapshot["vocal"];
    if vocal.get("fx_count").is_some_and(|n| *n != counts[0]) {
        return None;
    }
    // The legacy GUID list alone can omit unreadable inserts.
    if track == "Vocal" && vocal["fx_count"] == 0 && vocal["fx"].as_array().is_some_and(Vec::is_empty) {
        return Some("empty_vocal_chain");
    }
    let fx = candidate?;
    if fx["offline"] != true {
        return None;
    }
    if fx.get("slot_guid_matches").is_none() {
        return (fx["matched"] == true && fx["effect"] == effect).then_some("offline");
    }
    // REAPER can hide the name of an offline instance. Only the writer
    // can compare its GUID with the original stored on the project track.
    if fx["slot_guid_matches"] != true
        || fx["matched"] != false
        || fx.get("effect") != Some(&Value::Null)
        || !fx["enabled"].is_boolean()
        || !fx["controls"].as_object()?.is_empty()
        || ["eq_band", "eq_shelf", "wet_envelope", "static_wet"]
            .iter()
            .any(|key| !fx[*key].is_null())
    {
        return None;
    }
    if track == "Vocal" {
        let ids = vocal["fx"].as_array()?;
        let entry = ids.get(slot)?;
        let id = entry["id"].as_str()?;
        // Track bypass can disable an enabled insert, but not vice versa.
        if vocal["fx_count"] != ids.len()
            || (fx["enabled"] == true && !entry["enabled"].as_bool()?)
            || id.trim().is_empty()
            || ids.iter().filter(|x| x["id"] == id).count() != 1
        {
            return None;
        }
    }
    Some("offline")
}

fn stage(snapshot: &Value, spec: &Value, track: &str, slot: usize, role: &str, send: Option<f64>) -> Option<Value> {
    let effect = spec["effect"].as_str()?;
    let mut candidates = snapshot["native"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|fx| fx["track"] == track && fx["slot"] == slot);
    // A moved or replaced plugin may have the same display name and control indices.
    // Never attribute its values to the original effect.
    let candidate = candidates.next().filter(|_| candidates.next().is_none());
    let actual = candidate.filter(|fx| fx["matched"] == true && fx["effect"] == effect && fx["offline"] == false);
    let mut adjusted = false;
    let mut complete = true;
    let mut controls = vec![];
    for c in spec["controls"].as_array()? {
        let index = c["index"].as_u64()?;
        let label = c["label"].as_str()?;
        let unit = c["unit"].as_str()?;
        let planned = c["value"].as_f64()?;
        let measured = actual.and_then(|fx| fx["controls"].get(index.to_string())?.as_f64());
        // Match the numeric display tolerances used by foundation.lua.
        let tolerance = if label.ends_with("Hipass") || label.ends_with("Lowpass") {
            1.
        } else {
            0.001
        };
        complete &= measured.is_some();
        adjusted |= measured.is_some_and(|v| (v - planned).abs() > tolerance);
        controls.push(json!({"index":index,"label":label,"planned":planned,"measured":measured,"unit":unit}));
    }
    if controls.is_empty() {
        return None;
    }
    let routing = send.map(|planned| {
        let measured = actual.and_then(|fx| fx["send_db"].as_f64());
        let routed = actual.and_then(|fx| fx["routed"].as_bool());
        complete &= measured.is_some() && routed == Some(true);
        adjusted |= measured.is_some_and(|v| !super::same_db(v, planned));
        json!({"routed":routed,"planned_send_db":planned,"measured_send_db":measured})
    });
    let mut result = json!({"track":track,"slot":slot,"role":role,"effect":effect,"controls":controls,"routing":routing});
    if role == "leveling" && effect == "ReaComp" && track == "Vocal" {
        // foundation.lua requires REAPER Wet at 100% on import. It is not
        // one of the plugin controls. Older snapshots lack the static flag.
        let measured = actual
            .filter(|fx| fx["wet_envelope"].is_null() && fx.get("static_wet").is_none_or(|flag| flag == true))
            .and_then(|fx| fx["controls"]["22"].as_f64())
            .filter(|v| (0.0..=100.0).contains(v));
        complete &= measured.is_some();
        adjusted |= measured.is_some_and(|v| v < 100.);
        result["host_wet_percent"] = json!({"planned":100,"measured":measured});
    }
    if let Some(planned) = spec.get("eq_band") {
        let (key, index, kind) = match role {
            "low_mid" => ("eq_band", 1, 8),
            "tone" => ("eq_shelf", 3, 1),
            _ => return None,
        };
        if effect != "ReaEQ" || track != "Vocal" || planned != &json!({"index":index,"type":kind,"enabled":true}) {
            return None;
        }
        // A disabled or reshaped band can still display the planned Hz, gain and width.
        let measured = actual.and_then(|fx| {
            let band = &fx[key];
            let kind = band["type"].as_u64()?;
            let enabled = band["enabled"].as_bool()?;
            (band["index"] == index).then(|| json!({"index":index,"type":kind,"enabled":enabled}))
        });
        complete &= measured.is_some();
        adjusted |= measured.as_ref().is_some_and(|band| band != planned);
        result["eq_band"] = json!({"planned":planned,"measured":measured});
    }
    if let Some(planned) = spec.get("wet_points") {
        if role != "de_essing" || effect != "ReaComp" || track != "Vocal" {
            return None;
        }
        let check = wet_check(planned, actual);
        let status = match check {
            None => "unavailable",
            Some((false, _)) => "adjusted",
            Some((true, _)) => "confirmed",
        };
        complete &= check.is_some();
        adjusted |= status == "adjusted";
        result["wet_envelope"] = json!({"status":status,"planned_points":planned.as_array().map(Vec::len),
            "measured_points":check.map(|(_, count)| count)});
    }
    let status = match actual.and_then(|fx| fx["enabled"].as_bool()) {
        None => "unavailable",
        Some(false) => "bypassed",
        Some(true) if !complete => "unavailable",
        Some(true) if adjusted => "adjusted",
        Some(true) => "confirmed",
    };
    result["status"] = json!(status);
    if status == "unavailable" {
        if let Some(reason) = unavailable_reason(snapshot, track, slot, effect, candidate) {
            result["unavailable_reason"] = json!(reason);
        }
    }
    Some(result)
}

fn display(value: &Value, unit: &str) -> String {
    let Some(x) = value.as_f64() else { return "unavailable".into() };
    let unit = super::control_unit(value, unit);
    match unit {
        "off" if x == 0. => "off".into(),
        "off" => "on".into(),
        ":1" | "%" | "" => format!("{x}{unit}"),
        _ => format!("{x} {unit}"),
    }
}

fn band_setting(band: &Value) -> String {
    let (Some(kind), Some(on)) = (band["type"].as_u64(), band["enabled"].as_bool()) else {
        return "unavailable".into();
    };
    let shape = match kind {
        1 => "high shelf (type 1)".into(),
        8 => "bell (type 8)".into(),
        _ => format!("type {kind}"),
    };
    format!("{shape}, switch {}", if on { "on" } else { "off" })
}

pub(super) fn text(result: &Value) -> Vec<String> {
    if result == "unplanned" {
        return vec!["No effects were planned for the balance project.".into()];
    }
    let Some(stages) = result["stages"].as_array() else {
        return vec!["FX unavailable. Check the saved report and snapshot version.".into()];
    };
    let mut lines = vec![];
    for fx in stages {
        let name = |k: &str| fx[k].as_str().unwrap_or("unknown");
        lines.push(format!(
            "{} | {} | {} | {}",
            name("track"),
            name("role"),
            name("effect"),
            name("status")
        ));
        match name("unavailable_reason") {
            "offline" => lines.push("  The original slot is offline. The effect name comes from the plan.".into()),
            "empty_vocal_chain" if fx["slot"] == 0 => lines.push("  The vocal FX chain was empty at capture.".into()),
            _ => {}
        }
        for control in fx["controls"].as_array().into_iter().flatten() {
            let unit = control["unit"].as_str().unwrap_or_default();
            lines.push(format!(
                "  {} | planned {} | snapshot {}",
                control["label"].as_str().unwrap_or_default(),
                display(&control["planned"], unit),
                display(&control["measured"], unit)
            ));
        }
        if name("effect") == "ReaEQ" && name("role") == "low_mid" {
            if let Some(eq) = fx.get("eq_band") {
                lines.push(format!(
                    "  Band 2 | planned {} | snapshot {}",
                    band_setting(&eq["planned"]),
                    band_setting(&eq["measured"])
                ));
            } else {
                lines.push("  Legacy plan | numeric controls only | Band 2 shape and switch unverified".into());
            }
            if name("status") == "bypassed" {
                lines.push("  ReaEQ or track FX bypassed. The band switch alone cannot enable processing.".into());
            }
        }
        if name("role") == "tone" {
            lines.push(format!(
                "  Band 4 | planned {} | snapshot {}",
                band_setting(&fx["eq_band"]["planned"]),
                band_setting(&fx["eq_band"]["measured"])
            ));
        }
        if let Some(wet) = fx.get("host_wet_percent") {
            lines.push(format!("  Host Wet | import 100% | snapshot {}", display(&wet["measured"], "%")));
        }
        let wet = &fx["wet_envelope"];
        if let Some(status) = wet["status"].as_str() {
            lines.push(format!(
                "  Wet envelope | {status} | planned {} points | snapshot {}",
                display(&wet["planned_points"], ""),
                display(&wet["measured_points"], "")
            ));
        }
        let route = &fx["routing"];
        if route.is_object() {
            let routed = route["routed"] == true;
            let verified = routed && route["measured_send_db"].is_number() && matches!(name("status"), "confirmed" | "adjusted");
            let state = if verified { "confirmed" } else { "unavailable" };
            lines.push(format!(
                "  Post-fader send | routing {state} | planned send {} | snapshot {}",
                display(&route["planned_send_db"], "dB"),
                display(&route["measured_send_db"], "dB")
            ));
            if routed && name("status") == "bypassed" {
                lines.push("  Check the send. The bypassed return effect may double the dry vocal.".into());
            }
        }
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture() -> (tempfile::TempDir, Value, Value) {
        let dir = tempfile::tempdir().unwrap();
        let report = json!({
            "run":"take", "ok":true,
            "foundation":{"entry":"Open Foundation.lua","stages":[
                {"role":"leveling","effect":"ReaComp","controls":[
                    {"index":0,"label":"Threshold","unit":"dB","value":-20},
                    {"index":6,"label":"Lowpass","unit":"Hz","value":20000}
                ]}
            ]},
            "space":{"entry":"Open Space.lua","mode":"post_fader","wet_only":true,"returns":[
                {"effect":"ReaVerbate","send_db":-24,"controls":[{"index":2,"label":"Room size","unit":"%","value":35}]},
                {"effect":"ReaDelay","send_db":-34,"controls":[{"index":3,"label":"1: Length (time)","unit":"ms","value":120}]}
            ]}
        });
        let path = dir.path().join("report.json");
        fs::write(&path, report.to_string()).unwrap();
        let manifest = json!({"run":"take","report_sha256":super::super::hash(&path).unwrap()});
        let snapshot = json!({"run":"take","variant":"Space","native":[
            {"track":"Vocal","slot":0,"effect":"ReaComp","matched":true,"enabled":true,"offline":false,
             "controls":{"0":-20,"6":19999,"22":100},"wet_envelope":null,"routed":true,"send_db":null},
            {"track":"Vocal Room","slot":0,"effect":"ReaVerbate","matched":true,"enabled":true,"offline":false,
             "controls":{"2":35},"routed":true,"send_db":-24},
            {"track":"Vocal Echo","slot":0,"effect":"ReaDelay","matched":true,"enabled":true,"offline":false,
             "controls":{"3":120},"routed":true,"send_db":-34}
        ]});
        (dir, manifest, snapshot)
    }

    #[test]
    fn context_distinguishes_changed_and_unverifiable_effects() {
        let (dir, manifest, mut s) = fixture();
        s["vocal"] = json!({"fx_count":1,"fx":[{"id":"private","enabled":true}]});
        let context = |snapshot: &Value| {
            let fx = compare(dir.path(), &manifest, snapshot);
            super::super::edit_context::compare(&[], &[], snapshot, &fx)["vocal_return_fx"].clone()
        };
        assert_eq!(context(&s), "matched");
        let mut change = s.clone();
        change["native"][2]["send_db"] = json!(-30);
        assert_eq!(context(&change), "changed");
        change["native"][2]["matched"] = json!(false);
        assert_eq!(context(&change), "unknown");
        change = s.clone();
        change["native"][1]["enabled"] = json!(false);
        assert_eq!(context(&change), "changed");
        change = s.clone();
        change["native"][1]["offline"] = json!(true);
        assert_eq!(context(&change), "unknown");
        change = s.clone();
        change["native"].as_array_mut().unwrap().push(s["native"][1].clone());
        assert_eq!(context(&change), "unknown");
        change["native"][3]["slot"] = json!(1);
        assert_eq!(context(&change), "changed");
        s["variant"] = json!("Foundation");
        assert_eq!(context(&s), "changed");
        s["native"].as_array_mut().unwrap().truncate(1);
        assert_eq!(context(&s), "matched");
        s["vocal"]["fx_count"] = json!(0);
        assert_eq!(context(&s), "unknown");
    }

    #[test]
    fn compare_only_the_selected_variant_and_its_verified_report() {
        let (dir, m, mut s) = fixture();
        let check = |s: &Value| compare(dir.path(), &m, s);
        assert_eq!(check(&json!({})), "unavailable");
        s["variant"] = json!("unknown");
        assert_eq!(check(&s), "unavailable");
        s["variant"] = json!("Meek");
        assert_eq!(check(&s), "unplanned");
        s["variant"] = json!("Foundation");
        let fx = check(&s);
        assert_eq!(fx["stages"].as_array().unwrap().len(), 1);
        assert_eq!(fx["stages"][0]["status"], "confirmed");
        assert!(fx["stages"][0]["routing"].is_null());
        assert_eq!(compare(dir.path(), &json!({"run":"take"}), &s), "unavailable");
        let mut other = m.clone();
        other["run"] = json!("other");
        s["run"] = json!("other");
        assert_eq!(compare(dir.path(), &other, &s), "unavailable");
        s["run"] = json!("take");
        let report = dir.path().join("report.json");
        let intact = fs::read_to_string(&report).unwrap();
        fs::write(&report, intact + " ").unwrap();
        assert_eq!(check(&s), "unavailable");
        fs::remove_file(&report).unwrap();
        assert_eq!(check(&s), "unavailable");
    }

    #[test]
    fn control_edits_bypass_and_send_changes_are_independent() {
        let (dir, m, mut s) = fixture();
        let check = |s: &Value| compare(dir.path(), &m, s);
        assert!(check(&s)["stages"].as_array().unwrap().iter().all(|fx| fx["status"] == "confirmed"));
        s["native"][0]["controls"]["0"] = json!(-18);
        s["native"][1]["enabled"] = json!(false);
        s["native"][2]["send_db"] = json!(-30);
        let fx = check(&s);
        let stages = &fx["stages"];
        assert_eq!(stages[0]["status"], "adjusted");
        assert_eq!(stages[0]["controls"][0]["planned"], -20.);
        assert_eq!(stages[0]["controls"][0]["measured"], -18.);
        assert_eq!(stages[0]["controls"][0]["unit"], "dB");
        assert_eq!(stages[1]["status"], "bypassed");
        assert_eq!(stages[2]["status"], "adjusted");
        assert_eq!(stages[2]["routing"]["measured_send_db"], -30.);
        let lines = text(&fx).join("\n");
        assert!(lines.contains("Threshold | planned -20 dB | snapshot -18 dB"));
        assert!(lines.contains("Post-fader send | routing confirmed | planned send -34 dB | snapshot -30 dB"));
        s["native"][2]["routed"] = json!(false);
        assert_eq!(check(&s)["stages"][2]["status"], "unavailable");
    }

    #[test]
    fn a_routed_send_alone_cannot_confirm_a_bypassed_or_incomplete_return() {
        let (dir, m, original) = fixture();
        let check = |s: &Value| compare(dir.path(), &m, s);
        let clean = text(&check(&original)).join("\n");
        assert!(clean.contains("Post-fader send | routing confirmed | planned send -24 dB | snapshot -24 dB"));
        assert!(!clean.contains("double the dry vocal"));
        for key in ["bypass", "enabled", "send_db"] {
            let mut s = original.clone();
            if key == "bypass" {
                s["native"][1]["enabled"] = json!(false);
            } else {
                s["native"][1].as_object_mut().unwrap().remove(key);
            }
            let fx = check(&s);
            let room = &fx["stages"][1];
            assert_eq!(room["status"], if key == "bypass" { "bypassed" } else { "unavailable" });
            assert_eq!(room["routing"]["routed"], true);
            assert_eq!(room["routing"]["measured_send_db"].as_f64(), s["native"][1]["send_db"].as_f64());
            let lines = text(&fx).join("\n");
            assert!(lines.contains("Post-fader send | routing unavailable | planned send -24 dB"));
            assert_eq!(lines.contains("double the dry vocal"), key == "bypass");
        }
    }

    #[test]
    fn send_changes_at_one_hundredth_db_count_in_both_directions() {
        let (dir, m, mut s) = fixture();
        for sign in [-1., 1.] {
            for (change, status) in [(0.009, "confirmed"), (0.01, "adjusted")] {
                s["native"][2]["send_db"] = json!(-34. + sign * change);
                let fx = compare(dir.path(), &m, &s);
                assert_eq!(fx["stages"][2]["status"], status);
            }
        }
    }

    #[test]
    fn eq_band_edits_are_distinct_from_numeric_controls_and_stage_bypass() {
        let mut spec = json!({"controls":[
            {"index":3,"label":"Freq-Band 2","unit":"Hz","value":350},
            {"index":4,"label":"Gain-Band 2","unit":"dB","value":-1},
            {"index":5,"label":"BW-Band 2","unit":"octaves","value":1}
        ],"effect":"ReaEQ","role":"low_mid"});
        let mut s = json!({"native":[{"track":"Vocal","slot":0,"effect":"ReaEQ","matched":true,
            "enabled":true,"offline":false,"controls":{"3":350,"4":-1,"5":1}}]});
        let check = |spec: &Value, s: &Value| stage(s, spec, "Vocal", 0, "low_mid", None).unwrap();
        let review = |stage: &Value| text(&json!({"stages":[stage]})).join("\n");
        let legacy = check(&spec, &s);
        assert_eq!(legacy["status"], "confirmed");
        assert!(legacy.get("eq_band").is_none());
        assert!(review(&legacy).contains("numeric controls only | Band 2 shape and switch unverified"));
        assert!(!review(&legacy).contains("bell"));
        spec["eq_band"] = json!({"index":1,"type":8,"enabled":true});
        assert_eq!(check(&spec, &s)["status"], "unavailable");
        assert!(review(&check(&spec, &s)).contains("planned bell (type 8), switch on | snapshot unavailable"));
        s["native"][0]["eq_band"] = spec["eq_band"].clone();
        assert_eq!(check(&spec, &s)["status"], "confirmed");
        let active = review(&check(&spec, &s));
        assert!(active.contains("Band 2 | planned bell (type 8), switch on | snapshot bell (type 8), switch on"));
        assert!(!active.contains("bypassed"));
        let mut bypass = s.clone();
        bypass["native"][0]["enabled"] = json!(false);
        let bypassed = review(&check(&spec, &bypass));
        assert!(bypassed.contains("snapshot bell (type 8), switch on"));
        assert!(bypassed.contains("ReaEQ or track FX bypassed"));
        let mut wider = s.clone();
        wider["native"][0]["controls"]["5"] = json!(1.5);
        let width = check(&spec, &wider);
        assert_eq!(width["controls"][2]["unit"], "octaves");
        assert!(review(&width).contains("BW-Band 2 | planned 1 octave | snapshot 1.5 octaves"));
        for (field, value, expected) in [
            ("type", json!(0), "adjusted"),
            ("enabled", json!(false), "adjusted"),
            ("type", json!(null), "unavailable"),
            ("enabled", json!(1), "unavailable"),
            ("index", json!(2), "unavailable"),
        ] {
            let mut edited = s.clone();
            edited["native"][0]["eq_band"][field] = value;
            let result = check(&spec, &edited);
            assert_eq!(result["status"], expected, "{field}");
            assert_eq!(result["controls"], legacy["controls"]);
            assert_eq!(result["eq_band"]["measured"].is_null(), expected == "unavailable");
            if field == "type" && expected == "adjusted" {
                assert!(review(&result).contains("snapshot type 0, switch on"));
            }
            edited["native"][0]["enabled"] = json!(false);
            assert_eq!(check(&spec, &edited)["status"], "bypassed");
        }
        s["native"][0]["eq_band"]["enabled"] = json!(false);
        let result = check(&spec, &s);
        assert!(review(&result).contains("snapshot bell (type 8), switch off"));
        assert!(!review(&result).contains("bypassed"));
        s["native"][0]["matched"] = json!(false);
        assert!(check(&spec, &s)["eq_band"]["measured"].is_null());
    }

    #[test]
    fn the_shelf_needs_its_own_band_reading() {
        let shelf = json!({"index":3,"type":1,"enabled":true});
        let mut spec = json!({"controls":[{"index":10,"label":"Gain-High Shelf 4","unit":"dB","value":4}],
            "effect":"ReaEQ","role":"tone","eq_band":shelf});
        let mut s = json!({"native":[{"track":"Vocal","slot":0,"effect":"ReaEQ","matched":true,
            "enabled":true,"offline":false,"controls":{"10":4},"eq_band":shelf}]});
        let status = |spec: &Value, s: &Value| stage(s, spec, "Vocal", 0, "tone", None).unwrap()["status"].clone();
        assert_eq!(status(&spec, &s), "unavailable");
        s["native"][0]["eq_shelf"] = shelf.clone();
        assert_eq!(status(&spec, &s), "confirmed");
        let lines = text(&json!({"stages":[stage(&s, &spec, "Vocal", 0, "tone", None).unwrap()]})).join("\n");
        assert!(lines.contains("Band 4 | planned high shelf (type 1), switch on | snapshot high shelf (type 1), switch on"));
        s["native"][0]["controls"]["10"] = json!(2);
        assert_eq!(status(&spec, &s), "adjusted");
        s["native"][0]["controls"]["10"] = json!(4);
        s["native"][0]["eq_shelf"]["enabled"] = json!(false);
        assert_eq!(status(&spec, &s), "adjusted");
        spec["eq_band"]["index"] = json!(1);
        assert!(stage(&s, &spec, "Vocal", 0, "tone", None).is_none());
    }

    #[test]
    fn leveling_checks_host_wet_even_when_the_plan_only_lists_plugin_controls() {
        let (dir, m, mut s) = fixture();
        s["variant"] = json!("Foundation");
        s["native"].as_array_mut().unwrap().truncate(1);
        s["vocal"] = json!({"fx_count":1,"fx":[{"id":"test","enabled":true}]});
        let check = |s: &Value| compare(dir.path(), &m, s);
        let baseline = check(&s);
        for (wet, status, context) in [
            (0, "adjusted", "changed"),
            (75, "adjusted", "changed"),
            (100, "confirmed", "matched"),
        ] {
            s["native"][0]["controls"]["22"] = json!(wet);
            let fx = check(&s);
            let compressor = &fx["stages"][0];
            assert_eq!(compressor["status"], status);
            assert_eq!(compressor["controls"], baseline["stages"][0]["controls"]);
            assert_eq!(compressor["host_wet_percent"]["measured"], f64::from(wet));
            assert_eq!(super::super::edit_context::compare(&[], &[], &s, &fx)["vocal_return_fx"], context);
            assert!(text(&fx).join("\n").contains(&format!("Host Wet | import 100% | snapshot {wet}%")));
        }
        s["native"][0]["controls"]["22"] = json!(0);
        s["native"][0]["static_wet"] = json!(true);
        assert_eq!(check(&s)["stages"][0]["status"], "adjusted");
        s["native"][0]["enabled"] = json!(false);
        assert_eq!(check(&s)["stages"][0]["status"], "bypassed");
    }

    #[test]
    fn leveling_does_not_guess_wet_for_missing_or_automated_readings() {
        let (dir, m, mut s) = fixture();
        let check = |s: &Value| compare(dir.path(), &m, s)["stages"][0].clone();
        for wet in [json!(null), json!("0"), json!(-1), json!(101)] {
            s["native"][0]["controls"]["22"] = wet;
            assert_eq!(check(&s)["status"], "unavailable");
            assert!(check(&s)["host_wet_percent"]["measured"].is_null());
        }
        s["native"][0]["controls"].as_object_mut().unwrap().remove("22");
        s["native"][0].as_object_mut().unwrap().remove("wet_envelope");
        assert_eq!(check(&s)["status"], "unavailable");
        assert_eq!(check(&s)["controls"][0]["measured"], -20.);
        s["native"][0]["controls"]["22"] = json!(0);
        s["native"][0]["static_wet"] = json!(false);
        s["native"][0]["wet_envelope"] = Value::Null;
        assert_eq!(check(&s)["status"], "unavailable");
        assert!(check(&s)["host_wet_percent"]["measured"].is_null());
        s["native"][0]["static_wet"] = json!(true);
        s["native"][0]["wet_envelope"] = json!({"active":true,"points":[[0,0,0]]});
        assert_eq!(check(&s)["status"], "unavailable");
        assert!(check(&s)["host_wet_percent"]["measured"].is_null());
        s["native"][0]["wet_envelope"] = Value::Null;
        s["native"][0]["controls"].as_object_mut().unwrap().remove("0");
        assert_eq!(check(&s)["status"], "unavailable");
    }

    #[test]
    fn wet_automation_is_compared_only_for_a_planned_envelope() {
        let (_dir, _, mut snapshot) = fixture();
        let mut spec = json!({"effect":"ReaComp","role":"de_essing","controls":[
            {"index":0,"label":"Threshold","unit":"dB","value":-20}
        ]});
        let check = |spec: &Value, s: &Value| stage(s, spec, "Vocal", 0, "de_essing", None).unwrap();
        snapshot["native"][0]["controls"]["22"] = json!(0);
        snapshot["native"][0]["static_wet"] = json!(false);
        let legacy = check(&spec, &snapshot);
        assert_eq!(legacy["status"], "confirmed");
        assert!(legacy.get("wet_envelope").is_none());
        spec["wet_points"] = json!([[0, 0], [100, 0], [150, 0.25], [900, 0.25], [950, 0]]);
        assert_eq!(check(&spec, &snapshot)["status"], "unavailable");
        snapshot["native"][0]["wet_envelope"] = json!({"active":true,
            "points":[[0,0,0],[100.5,0,0],[150,0.24999,0],[900,0.25,0],[950,0,0]]});
        let result = check(&spec, &snapshot);
        assert_eq!(result["status"], "confirmed");
        assert_eq!(result["wet_envelope"]["measured_points"], 5);
        assert!(result.get("host_wet_percent").is_none());
        assert!(text(&json!({"stages":[result]})).join("\n").contains("Wet envelope | confirmed"));

        for (field, value, expected) in [
            ("/wet_envelope/active", json!(false), "adjusted"),
            ("/wet_envelope/points", json!([]), "adjusted"),
            ("/wet_envelope/points/1/0", json!(100.51), "adjusted"),
            ("/wet_envelope/points/2/1", json!(0.24998), "adjusted"),
            ("/wet_envelope/points/3/2", json!(1), "adjusted"),
            ("/wet_envelope/points/4/1", json!(null), "unavailable"),
            ("/wet_envelope/points/3", json!([900, 0.25]), "unavailable"),
            ("/wet_envelope", json!(null), "unavailable"),
            ("/offline", json!(true), "unavailable"),
            ("/matched", json!(false), "unavailable"),
            ("/slot", json!(1), "unavailable"),
        ] {
            let mut edited = snapshot.clone();
            *edited["native"][0].pointer_mut(field).unwrap() = value;
            let result = check(&spec, &edited);
            assert_eq!(result["status"], expected, "{field}");
            assert_eq!(result["wet_envelope"]["status"], expected, "{field}");
        }
        snapshot["native"][0]["wet_envelope"]["points"] = Value::Array(vec![Value::Null; 32770]);
        assert_eq!(check(&spec, &snapshot)["status"], "unavailable");
        snapshot["native"][0]["enabled"] = json!(false);
        assert_eq!(check(&spec, &snapshot)["status"], "bypassed");
    }

    #[test]
    fn explain_offline_only_for_the_unique_original_slot() {
        let (dir, m, mut s) = fixture();
        s["vocal"] = json!({"fx_count":1,"fx":[{"id":"private-id","enabled":true}]});
        s["native"][0]["offline"] = json!(true);
        s["native"][0]["controls"] = json!({});
        let check = |s: &Value| compare(dir.path(), &m, s);
        let fx = check(&s);
        let stage = &fx["stages"][0];
        assert_eq!(stage["status"], "unavailable");
        assert_eq!(stage["unavailable_reason"], "offline");
        assert!(stage["host_wet_percent"]["measured"].is_null());
        assert!(text(&fx).join("\n").contains("The original slot is offline."));
        assert!(!fx.to_string().contains("private-id"));
        let mut contradictory = s.clone();
        contradictory["vocal"] = json!({"fx_count":0,"fx":[]});
        assert!(check(&contradictory)["stages"][0].get("unavailable_reason").is_none());
        for (key, value) in [
            ("offline", Value::Null),
            ("offline", json!(false)),
            ("matched", json!(false)),
            ("matched", Value::Null),
            ("effect", json!("ReaEQ")),
            ("slot", json!(1)),
        ] {
            let mut changed = s.clone();
            changed["native"][0][key] = value;
            assert!(check(&changed)["stages"][0].get("unavailable_reason").is_none(), "{key}");
        }
        let duplicate = s["native"][0].clone();
        s["native"].as_array_mut().unwrap().push(duplicate);
        assert!(check(&s)["stages"][0].get("unavailable_reason").is_none());
    }

    #[test]
    fn an_unnamed_offline_slot_can_explain_absence_but_never_supply_measurements() {
        let (dir, m, mut s) = fixture();
        s["variant"] = json!("Foundation");
        s["vocal"] = json!({"fx_count":1,"fx":[{"id":"private-id","enabled":true}]});
        s["native"] = json!([{"track":"Vocal","slot":0,"effect":null,"matched":false,"offline":true,
            "slot_guid_matches":true,"enabled":true,"controls":{},"send_db":null,"routed":true}]);
        let check = |s: &Value, explained: bool| {
            let fx = compare(dir.path(), &m, s);
            let stage = &fx["stages"][0];
            assert_eq!(stage["status"], "unavailable");
            assert_eq!(stage.get("unavailable_reason").is_some(), explained);
            assert!(stage["host_wet_percent"]["measured"].is_null());
            assert!(stage["controls"].as_array().unwrap().iter().all(|c| c["measured"].is_null()));
            let summary = text(&fx).join("\n");
            assert_eq!(summary.contains("The original slot is offline."), explained);
            for private in ["private-id", "slot_guid_matches"] {
                assert!(!summary.contains(private) && !fx.to_string().contains(private));
            }
            if explained {
                assert_eq!(stage["unavailable_reason"], "offline");
                assert_eq!(super::super::edit_context::compare(&[], &[], s, &fx)["vocal_return_fx"], "unknown");
            }
        };
        check(&s, true);
        for key in ["effect", "matched", "offline", "slot_guid_matches", "slot", "track"] {
            let mut partial = s.clone();
            partial["native"][0].as_object_mut().unwrap().remove(key);
            check(&partial, false);
        }
        for (key, value) in [
            ("offline", json!(false)),
            ("matched", json!(true)),
            ("slot_guid_matches", json!(false)),
            ("slot_guid_matches", json!("true")),
            ("effect", json!("ReaComp")),
            ("effect", json!("ReaEQ")),
            ("controls", json!({"0":-20,"6":20000,"22":100})),
            ("static_wet", json!(true)),
            ("slot", json!(1)),
        ] {
            let mut changed = s.clone();
            changed["native"][0][key] = value;
            check(&changed, false);
        }
        for vocal in [
            json!({"fx_count":0,"fx":[]}),
            json!({"fx_count":1,"fx":[]}),
            json!({"fx_count":1,"fx":[{"id":"private-id","enabled":false}]}),
            json!({"fx":s["vocal"]["fx"]}),
        ] {
            let mut changed = s.clone();
            changed["vocal"] = vocal;
            check(&changed, false);
        }
        let original = &s["native"][0];
        let mut duplicate = s.clone();
        duplicate["native"] = json!([original, original]);
        check(&duplicate, false);
        duplicate["native"][1]["slot"] = json!(1);
        duplicate["vocal"] = json!({"fx_count":2,"fx":[s["vocal"]["fx"][0],s["vocal"]["fx"][0]]});
        check(&duplicate, false);
    }

    #[test]
    fn explain_an_empty_vocal_chain_only_with_complete_enumeration() {
        let (dir, m, mut s) = fixture();
        let original = s["native"][0].clone();
        s["vocal"] = json!({"fx_count":0,"fx":[]});
        s["native"].as_array_mut().unwrap().remove(0);
        let check = |s: &Value| compare(dir.path(), &m, s);
        let fx = check(&s);
        assert_eq!(fx["stages"][0]["status"], "unavailable");
        assert_eq!(fx["stages"][0]["unavailable_reason"], "empty_vocal_chain");
        assert_eq!(fx["stages"][1]["status"], "confirmed");
        assert!(text(&fx).join("\n").contains("The vocal FX chain was empty at capture."));
        s["native"][0]["offline"] = json!(true);
        assert_eq!(check(&s)["stages"][1]["unavailable_reason"], "offline");
        s["variant"] = json!("Foundation");
        s["native"] = json!([]);
        assert_eq!(check(&s)["stages"][0]["unavailable_reason"], "empty_vocal_chain");
        for (key, value) in [
            ("vocal", json!({"fx":[]})),
            ("vocal", json!({"fx_count":0})),
            ("vocal", json!({"fx_count":1,"fx":[]})),
            ("vocal", json!({"fx_count":0,"fx":[{}]})),
            ("native", Value::Null),
            ("native", json!([{}])),
            ("native", json!([{"track":"Vocal","slot":1}])),
            ("native", json!([original])),
        ] {
            let mut changed = s.clone();
            changed[key] = value;
            assert!(check(&changed)["stages"][0].get("unavailable_reason").is_none(), "{key}");
        }
    }

    #[test]
    fn ambiguous_offline_or_replaced_effects_never_supply_measurements() {
        let (dir, m, s) = fixture();
        let check = |s: &Value| compare(dir.path(), &m, s)["stages"][0].clone();
        for (key, value) in [
            ("matched", json!(false)),
            ("effect", json!("ReaEQ")),
            ("offline", json!(true)),
            ("slot", json!(1)),
            ("track", json!("Other")),
            ("controls", json!({"6":20000})),
        ] {
            let mut changed = s.clone();
            changed["native"][0][key] = value;
            let stage = check(&changed);
            assert_eq!(stage["status"], "unavailable", "{key}");
            assert!(stage["controls"][0]["measured"].is_null());
            assert!(stage["host_wet_percent"]["measured"].is_null());
        }
        for native in [json!(null), json!([]), json!([s["native"][0], s["native"][0]])] {
            let mut changed = s.clone();
            changed["native"] = native;
            let stage = check(&changed);
            assert_eq!(stage["status"], "unavailable");
            assert!(stage["controls"][0]["measured"].is_null());
            assert!(stage["host_wet_percent"]["measured"].is_null());
        }
    }
}
