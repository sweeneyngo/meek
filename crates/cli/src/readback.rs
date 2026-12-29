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

fn stage(snapshot: &Value, spec: &Value, track: &str, slot: usize, role: &str, send: Option<f64>) -> Option<Value> {
    let effect = spec["effect"].as_str()?;
    let mut candidates = snapshot["native"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|fx| fx["track"] == track && fx["slot"] == slot);
    // A moved or replaced plugin may have the same display name and control indices.
    // Never attribute its values to the original effect.
    let actual = candidates
        .next()
        .filter(|fx| candidates.next().is_none() && fx["matched"] == true && fx["effect"] == effect && fx["offline"] == false);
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
        adjusted |= measured.is_some_and(|v| (v - planned).abs() >= 0.01);
        json!({"routed":routed,"planned_send_db":planned,"measured_send_db":measured})
    });
    let status = match actual.and_then(|fx| fx["enabled"].as_bool()) {
        None => "unavailable",
        Some(false) => "bypassed",
        Some(true) if !complete => "unavailable",
        Some(true) if adjusted => "adjusted",
        Some(true) => "confirmed",
    };
    Some(json!({"track":track,"slot":slot,"role":role,"effect":effect,"status":status,"controls":controls,"routing":routing}))
}

fn display(value: &Value, unit: &str) -> String {
    let Some(x) = value.as_f64() else { return "unavailable".into() };
    match unit {
        "off" if x == 0. => "off".into(),
        "off" => "on".into(),
        ":1" | "%" | "" => format!("{x}{unit}"),
        _ => format!("{x} {unit}"),
    }
}

pub(super) fn text(result: &Value) -> Vec<String> {
    if result == "unplanned" {
        return vec!["FX unplanned. Only planned gain changes are compared.".into()];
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
        for control in fx["controls"].as_array().into_iter().flatten() {
            let unit = control["unit"].as_str().unwrap_or_default();
            lines.push(format!(
                "  {} | planned {} | snapshot {}",
                control["label"].as_str().unwrap_or_default(),
                display(&control["planned"], unit),
                display(&control["measured"], unit)
            ));
        }
        let route = &fx["routing"];
        if route.is_object() {
            let state = if route["routed"] == true { "confirmed" } else { "unavailable" };
            lines.push(format!(
                "  Post-fader wet return | routing {state} | planned send {} | snapshot {}",
                display(&route["planned_send_db"], "dB"),
                display(&route["measured_send_db"], "dB")
            ));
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
             "controls":{"0":-20,"6":19999},"routed":true,"send_db":null},
            {"track":"Vocal Room","slot":0,"effect":"ReaVerbate","matched":true,"enabled":true,"offline":false,
             "controls":{"2":35},"routed":true,"send_db":-24},
            {"track":"Vocal Echo","slot":0,"effect":"ReaDelay","matched":true,"enabled":true,"offline":false,
             "controls":{"3":120},"routed":true,"send_db":-34}
        ]});
        (dir, manifest, snapshot)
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
        assert!(lines.contains("planned send -34 dB | snapshot -30 dB"));
        s["native"][2]["routed"] = json!(false);
        assert_eq!(check(&s)["stages"][2]["status"], "unavailable");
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
        }
        for native in [json!(null), json!([]), json!([s["native"][0], s["native"][0]])] {
            let mut changed = s.clone();
            changed["native"] = native;
            let stage = check(&changed);
            assert_eq!(stage["status"], "unavailable");
            assert!(stage["controls"][0]["measured"].is_null());
        }
    }
}
