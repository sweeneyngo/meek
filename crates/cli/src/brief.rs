//! The short report. Everything it leaves out is in `--details` and report.json.
use super::Resolved;
use serde_json::Value;

const WIDTH: usize = 78;
const MOST: usize = 5;

fn rows(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn clock(samples: &Value) -> String {
    let s = samples.as_u64().unwrap_or(0) / 48000;
    format!("{}:{:02}", s / 60, s % 60)
}

/// Up to one decimal, without a trailing zero or a sign.
fn size(db: &Value) -> String {
    let text = format!("{:.1}", db.as_f64().unwrap_or(0.).abs());
    text.strip_suffix(".0").map_or(text.clone(), str::to_owned)
}

/// A label, then text that wraps under itself.
fn row(label: &str, column: usize, text: &str) -> String {
    let mut line = format!("  {label:column$}");
    if !label.is_empty() && !line.ends_with(' ') {
        line.push_str("  ");
    }
    let (mut out, mut used, mut first) = (String::new(), line.chars().count(), true);
    for word in text.split_whitespace() {
        let long = word.chars().count();
        if !first && used + 1 + long > WIDTH {
            out.push_str(&line);
            out.push('\n');
            line = " ".repeat(column + 2);
            (used, first) = (column + 2, true);
        }
        if !first {
            line.push(' ');
            used += 1;
        }
        line.push_str(word);
        used += long;
        first = false;
    }
    out + &line
}

fn advice(check: &Value, toned: bool) -> String {
    let value = size(&check["value"]);
    match check["kind"].as_str().unwrap_or_default() {
        "hard_to_hear" => match check["try_db"].as_f64() {
            Some(_) => format!(
                "Words may be hard to hear. Try the voice {} dB louder here.",
                size(&check["try_db"])
            ),
            None => "Words may be hard to hear. Compare with the lines around it.".into(),
        },
        "existing_room" => "The recording seems to have echo or room in it already. Use a dry export if you have one.".into(),
        "still_dry" => {
            "The voice is still drier than most records. More room would have been too much. Raise it by ear if you like.".into()
        }
        "quiet_voice" => format!("The voice sits {value} dB under the backing, lower than on most records. Try it louder."),
        "loud_voice" => "The voice sits further above the backing than on most records. Try it quieter.".into(),
        "wide_swings" => format!("The voice swings {value} dB between soft and loud, more than on most records. Check the soft words."),
        "boomy" => "The voice is boomier than on most records. Check the low notes.".into(),
        "sharp_s" => "Hissy consonants such as S and SH stick out more than on most records. Check a few of them with the backing.".into(),
        "large_move" if check["value"].as_f64() > Some(0.) => {
            format!("AA turned this part up {value} dB because it sank under the backing. Undo it if the quiet is deliberate.")
        }
        "large_move" => format!("AA turned this part down {value} dB because it stood out. Undo it if that is deliberate."),
        "no_high_end" => "The recording has almost no high end, so AA left it alone. Try a better export.".into(),
        "still_dull" if !toned => "The voice is duller than most records. A clearer recording would help most.".into(),
        "still_dull" => "The voice is still duller than most records after the tone change. A clearer recording would help most.".into(),
        "too_bright" => "The voice is brighter than most records. Check that it does not hurt.".into(),
        "big_boost" => format!("The recording is dull, so AA added {value} dB of high end. Listen for hiss."),
        "unmeasured" => "There was too little steady singing to compare this mix with records. Judge it by ear.".into(),
        other => other.replace('_', " "),
    }
}

fn done(value: &Value, o: &Resolved) -> Vec<(&'static str, String)> {
    let plan = &value["plan"];
    if plan["neutral"] == true {
        return vec![("Nothing", "Both tracks stay as you exported them".into())];
    }
    let mut out = vec![];
    if let Some(n) = value["records"]["records"].as_u64() {
        out.push(("Aim", format!("Closer to the {n} records you added")));
    }
    let gap = plan["vocal_db"].as_f64().unwrap_or(0.) - plan["instrumental_db"].as_f64().unwrap_or(0.);
    let level = if gap.abs() < 0.05 {
        "Voice and backing already sit well together".into()
    } else {
        format!(
            "Voice {} {} dB against the backing",
            if gap > 0. { "raised" } else { "lowered" },
            size(&gap.into())
        )
    };
    out.push(("Level", level));
    let rides = rows(&plan["rides"]).len();
    if rides > 0 {
        let s = if rides == 1 { "" } else { "s" };
        out.push(("Volume moves", format!("{rides} place{s} evened out")));
    }
    if !o.inserts() {
        return out;
    }
    let foundation = &value["foundation"];
    let stage = |role: &str| rows(&foundation["stages"]).iter().find(|s| s["role"] == role);
    let tone = &foundation["tone"];
    let more = |key: &str| tone[key].as_f64().is_some_and(|x| x != 0.);
    let mut parts = vec![];
    if stage("tone").is_some() {
        if more("bell_gain_db") || more("shelf_gain_db") {
            parts.push("brighter");
        }
        if more("low_gain_db") {
            parts.push("less boom");
        }
    }
    if stage("low_mid").is_some() {
        parts.push("a small cut where voice and backing overlap");
    }
    let mut text = match parts.as_slice() {
        [] => "Unchanged".to_owned(),
        [one] => (*one).to_owned(),
        [most @ .., last] => format!("{} and {last}", most.join(", ")),
    };
    text[..1].make_ascii_uppercase();
    out.push(("Tone", text));
    let softened = rows(&foundation["evidence"]["response"]["deess_spans"]).len();
    out.push((
        "S sounds",
        match (stage("de_essing").is_some(), softened) {
            (false, _) => "Unchanged".into(),
            (true, 0) => "Softened when they get sharp".into(),
            (true, n) => format!("{n} softened"),
        },
    ));
    let response = &foundation["evidence"]["response"];
    let steady = response["post_ride_range_db"]
        .as_f64()
        .zip(response["typical_range_db"].as_f64())
        .is_some_and(|(moves, typical)| moves < typical);
    let compression = match (stage("leveling").is_some(), steady) {
        (true, _) => "Light, on the loudest words",
        (false, true) => "None. This voice is already steadier than most records",
        (false, false) => "None",
    };
    out.push(("Compression", compression.into()));
    if o.space().is_some() {
        let space = match rows(&value["space"]["returns"]).len() {
            0 => "None",
            1 => "A little room, no echo",
            _ => "A little room and echo",
        };
        out.push(("Space", space.into()));
    }
    out
}

fn unsure(value: &Value, o: &Resolved) -> Vec<String> {
    if value["plan"]["neutral"] == true {
        return vec![];
    }
    let mut out = vec!["Breaths and very soft words, which it can miss.".to_owned()];
    let tried = |s: &&Value| {
        !rows(&value["checks"])
            .iter()
            .any(|c| c["try_db"].is_number() && s["start"].as_u64() < c["end"].as_u64() && c["start"].as_u64() < s["end"].as_u64())
    };
    let sections: Vec<_> = rows(&value["sections"]).iter().filter(tried).take(3).collect();
    if !sections.is_empty() {
        let list: Vec<_> = sections
            .iter()
            .map(|s| {
                let db = s["audition_db"].as_f64().unwrap_or(0.);
                let way = if db > 0. { "up" } else { "down" };
                format!("{}-{} ({way} {} dB)", clock(&s["start"]), clock(&s["end"]), size(&s["audition_db"]))
            })
            .collect();
        out.push(format!("Volume changes it suggests but did not make: {}.", list.join(", ")));
    }
    if o.inserts() && value["foundation"]["evidence"].is_null() {
        out.push("Tone and compression. There was too little singing over the backing to judge them.".into());
    }
    if o.space().is_some() && value["space"]["evidence"]["reason"] == "check_existing_tail" {
        out.push("Room and echo. It added none, because the recording may already have some.".into());
    } else if o.space().is_some() && rows(&value["space"]["returns"]).is_empty() {
        out.push("Room and echo. It added none, because it could not measure enough singing over the backing.".into());
    }
    out
}

/// What the finished mix reads against records, how far to trust that, and what nobody checked.
fn compared(value: &Value) -> Vec<(&'static str, String)> {
    let measures = rows(&value["finish"]["measures"]);
    let name = |m: &Value| match m["measure"].as_str().unwrap_or_default() {
        "level_db" => Some("level"),
        "range_db" => Some("soft against loud"),
        "low_db" => Some("low end"),
        "mid_db" => Some("presence"),
        "air_db" => Some("high end"),
        "fall_db_per_s" => Some("dryness"),
        "steadiness_db" => Some("steadiness"),
        "reverb_lu" => Some("amount of reverb"),
        "clarity" => Some("clear words"),
        _ => None,
    };
    let list = |keep: &dyn Fn(&Value) -> bool| {
        let mut names: Vec<_> = measures.iter().filter(|m| keep(m)).filter_map(name).collect();
        let last = names.pop()?;
        let mut text = if names.is_empty() {
            last.to_owned()
        } else {
            format!("{} and {last}", names.join(", "))
        };
        text[..1].make_ascii_uppercase();
        Some(text)
    };
    let mut out = vec![];
    out.extend(list(&|m| m["in_range"] == true).map(|t| ("In range", t)));
    out.extend(list(&|m| m["in_range"] == false).map(|t| ("Outside", t)));
    out.extend(list(&|m| m["in_range"].is_null()).map(|t| ("No reading", t)));
    if !out.is_empty() {
        out.push(("How sure", "High on level, low on clear words, medium on the rest".into()));
        out.push((
            "Not checked",
            "Timing, tuning, clicks, noise, width, doubles, room in the backing and how sections contrast".into(),
        ));
    }
    out
}

pub(super) fn text(value: &Value, o: &Resolved) -> String {
    let name = o.session.vocal.file_stem().map(|s| s.to_string_lossy()).unwrap_or_default();
    let mut lines = vec![format!("AA mix plan for {name}"), String::new(), "Worth checking".into()];
    let checks = rows(&value["checks"]);
    let toned = rows(&value["foundation"]["stages"]).iter().any(|s| s["role"] == "tone");
    let mut notes: Vec<(String, String)> = checks
        .iter()
        .map(|c| {
            let place = if c["start"].is_number() {
                format!("{}-{}", clock(&c["start"]), clock(&c["end"]))
            } else {
                "Whole song".into()
            };
            (place, advice(c, toned))
        })
        .collect();
    if let Some(trim) = value["neutral_headroom"]["suggested_trim_db"].as_f64() {
        notes.push((
            "Whole song".into(),
            format!(
                "The tracks reach full scale. Turn separate copies of both down by {:.2} dB.",
                trim.abs()
            ),
        ));
    }
    if notes.is_empty() {
        let text = if value["plan"]["neutral"] == true {
            "Nothing was measured beyond the peaks, which are fine."
        } else {
            "Nothing stands out against finished records. Listen through once."
        };
        lines.push(row("", 0, text));
    }
    for (n, (place, note)) in notes.iter().take(MOST).enumerate() {
        lines.push(row(&format!("{}. {place}", n + 1), 15, note));
    }
    if notes.len() > MOST {
        let rest = if o.session.out.is_some() { "report.json" } else { "--json" };
        lines.push(row("", 0, &format!("{} more in {rest}.", notes.len() - MOST)));
    }
    lines.extend([String::new(), "What AA did".into()]);
    lines.extend(done(value, o).iter().map(|(label, text)| row(label, 14, text)));
    let against = compared(value);
    if !against.is_empty() {
        lines.extend([String::new(), "Finished mix against records (predicted)".into()]);
        lines.extend(against.iter().map(|(label, text)| row(label, 14, text)));
    }
    let open = unsure(value, o);
    if !open.is_empty() {
        lines.extend([String::new(), "AA is unsure about".into()]);
        lines.extend(open.iter().map(|text| row("", 0, text)));
    }
    lines.push(String::new());
    match &o.session.out {
        // The path stays on one line so it can be copied.
        Some(out) => {
            lines.push("Open it: in a new blank REAPER project run".into());
            lines.push(format!(
                "  {}",
                out.join(value["start"].as_str().unwrap_or("Open Meek.lua")).display()
            ));
            lines.push("Every setting and reason: report.json, or add --details.".into());
        }
        None => lines.push("Nothing was written. Every setting and reason: add --details.".into()),
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_text_wraps_under_itself_and_keeps_every_word() {
        let text = "word ".repeat(40);
        let wrapped = row("1. 0:00-0:30", 15, &text);
        assert!(wrapped.lines().count() > 1);
        assert!(wrapped.lines().all(|l| l.chars().count() <= WIDTH));
        assert!(wrapped.lines().skip(1).all(|l| l.starts_with(&" ".repeat(17))));
        assert_eq!(wrapped.matches("word").count(), 40);
    }

    #[test]
    fn decibels_read_plainly() {
        for (db, text) in [(1.5, "1.5"), (-6., "6"), (11.02, "11"), (0.04, "0")] {
            assert_eq!(size(&db.into()), text);
        }
    }
}
