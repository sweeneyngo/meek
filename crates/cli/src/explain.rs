//! Listening decisions for the proposed path. Host readback is a separate step.
use serde_json::Value;

fn rows(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn span(event: &Value, clock: f64) -> String {
    let seconds = |key: &str| event[key].as_f64().unwrap() / clock;
    format!("{:.3}-{:.3} s", seconds("start"), seconds("end"))
}

// The first dry warning can precede every selected consonant. Compare the
// original half-open ranges before rounding either set of times for display.
pub(super) fn deess_note(value: &Value, event: &Value) -> &'static str {
    let spans = rows(&value["foundation"]["evidence"]["response"]["deess_spans"]);
    if event["kind"] != "possible_sibilance" || spans.is_empty() {
        return "";
    }
    let start = event["start"].as_u64().unwrap();
    let end = event["end"].as_u64().unwrap();
    if spans.iter().any(|s| start < s[1].as_u64().unwrap() && s[0].as_u64().unwrap() < end) {
        " This cue overlaps a planned de-essing interval."
    } else {
        " No de-essing is planned here."
    }
}

fn moves_enough(response: &Value) -> Option<bool> {
    Some(response["post_ride_range_db"].as_f64()? >= response["typical_range_db"].as_f64().unwrap_or(5.))
}

// Mirror the responsive count rule. Counts alone cannot tell us how close
// any individual crest came to qualifying.
fn leveling_count(response: &Value) -> Option<(u64, u64)> {
    let active = response["active_windows"].as_u64()?;
    let peaks = response["peak_windows"].as_u64()?;
    if active < 3 || peaks > active || response["post_ride_frames"].as_u64()? < 300 || !moves_enough(response)? {
        return None;
    }
    Some((peaks, active.div_ceil(10).max(3)))
}

fn leveling_check(response: &Value, clock: f64) -> String {
    let cue = &response["leveling_check"];
    let where_to_listen = if cue.is_object() {
        let time = |v: &Value| format!("{:.2}-{:.2} s", v[0].as_f64().unwrap() / clock, v[1].as_f64().unwrap() / clock);
        format!(
            "Play through {} and the softer vocal at {}. The dry level drops at least {} dB.",
            time(&cue["peak"]),
            time(&cue["recovery"]),
            cue["drop_db"]
        )
    } else {
        let start = response["first_peak_start"].as_f64().unwrap() / clock;
        format!("Check {start:.2}-{:.2} s and the next soft sound.", start + 1.)
    };
    let count = match leveling_count(response) {
        Some((peaks, minimum)) if peaks == minimum => format!("Exactly {peaks} windows qualified, the minimum for this audition. "),
        _ => String::new(),
    };
    format!(
        "{count}{where_to_listen} After pre-FX rides the level spread is {} dB. Estimated steady reduction at a typical peak is {} dB. Match loudness and bypass only this insert. Listen for a flattened accent or a quieter syllable lost during release.",
        response["post_ride_range_db"], response["estimated_crest_reduction_db"]
    )
}

fn eq_check(evidence: &Value, clock: f64) -> String {
    let cue = &evidence["eq_audition"];
    let time = |v: &Value| format!("{:.2}-{:.2} s", v[0].as_f64().unwrap() / clock, v[1].as_f64().unwrap() / clock);
    let mut text = format!("Low mids overlap in {}% of paired frames.", evidence["low_mid_overlap_percent"]);
    if cue["overlap"].is_array() {
        text.push_str(&format!(" Check {} with the backing.", time(&cue["overlap"])));
        if cue["control"].is_array() {
            text.push_str(&format!(
                " Check vowel body at {} where the backing has less low-mid energy.",
                time(&cue["control"])
            ));
        }
    } else {
        text.push_str(" No sustained example found. Bypass Band 2 first.");
    }
    text.push_str(" Compare bypass, a small vocal fader move with EQ off and the Band 2 bell cut at matched loudness. Reset the fader between trials. Bypass if words are no clearer or vowels sound thin.");
    text
}

fn tone_check(tone: &Value) -> String {
    format!(
        "Against the low mids, 110-240 Hz reads {} dB, 1.25-2.5 kHz reads {} dB and 8-14 kHz reads {} dB. Finished records with low singers rarely exceed {} dB in the first and typically read {} and {} dB in the others. The low shelf changes {} dB, the bell adds {} dB around {} Hz and the shelf {} dB from {} Hz. The global gain changes {} dB so the loudness stays put. Compare with this insert bypassed. Lower the shelf if consonants turn sharp or noise rises between words.",
        tone["low_db"],
        tone["mid_db"],
        tone["air_db"],
        tone["most_low_db"],
        tone["typical_mid_db"],
        tone["typical_air_db"],
        tone["low_gain_db"],
        tone["bell_gain_db"],
        tone["bell_hz"],
        tone["shelf_gain_db"],
        tone["shelf_hz"],
        tone["trim_db"]
    )
}

fn deess_decision(plan: &Value, evidence: &Value, cues: usize) -> String {
    let response = &evidence["response"];
    let confirmed = response["deess_confirmed"].as_u64();
    if evidence["deess_threshold_db"].is_number() {
        let eligible = confirmed.or_else(|| response["deess_above_threshold"].as_u64());
        return if eligible == Some(3) && rows(&response["deess_spans"]).len() == 3 {
            let clock = plan["clock"].as_f64().unwrap();
            let starts: Vec<_> = rows(&response["deess_spans"])
                .iter()
                .map(|span| format!("{:.3}", span[0].as_f64().unwrap() / clock))
                .collect();
            format!(
                "Exactly three bursts qualified, the minimum for this insert. Check the words at {} s with the backing.",
                starts.join(", ")
            )
        } else {
            "Compare the selected consonants at matched loudness.".into()
        };
    }
    let reason = if plan["vocal"]["rate"].as_u64().is_some_and(|rate| rate < 24000) {
        "The vocal sample rate is below 24 kHz.".into()
    } else if let Some(n) = confirmed {
        let loud = &response["deess_above_threshold"];
        format!("{n} of {loud} bursts still qualified after checking borderline edges at 1 ms spacing. AA needs at least three.")
    } else if let Some(n) = response["deess_above_threshold"].as_u64() {
        let candidates = &response["deess_candidates"];
        format!("{n} of {candidates} candidates cleared the final 2 dB margin. AA needs at least three.")
    } else if let Some(n) = response["deess_candidates"].as_u64() {
        let events = &evidence["sibilant_events"];
        format!("{n} of {events} bursts passed the ride, context and level checks. AA needs at least three.")
    } else if let Some(n @ 0..=2) = evidence["sibilant_events"].as_u64() {
        format!("{n} of {cues} cues passed the vocal and backing level checks. AA needs at least three.")
    } else {
        return "No de-esser proposed. Check the marked sounds with the backing.".into();
    };
    format!("No de-esser proposed. {reason} Listen for repeated sharp sounds in the mix.")
}

pub(super) fn summary(value: &Value) -> Vec<String> {
    let plan = &value["plan"];
    if plan["neutral"] == true {
        return vec!["Proposed neutral comparison | Both tracks at unity. Check their summed peak before raising monitor volume.".into()];
    }
    let clock = plan["clock"].as_f64().unwrap();
    let rides = rows(&plan["rides"]);
    let stages = rows(&value["foundation"]["stages"]);
    let evidence = &value["foundation"]["evidence"];
    let sends = rows(&value["space"]["returns"]);
    let mut path = vec!["dry vocal"];
    let mut notes = vec![];
    let levels = rows(&plan["phrase_levels"]);
    let most = levels.iter().max_by(|a, b| {
        let size = |l: &Value| l["gain_db"].as_f64().unwrap_or(0.).abs();
        size(a).total_cmp(&size(b))
    });
    if let Some(most) = most {
        path.push("clip gain");
        notes.push(format!(
            "{} | The largest of {} phrase moves, {:+.1} dB. Compare it with the phrases around it. Bypass the clip's volume envelope if the contrast is deliberate.",
            span(most, clock),
            levels.len(),
            most["gain_db"].as_f64().unwrap_or(0.)
        ));
    }
    if let Some(first) = rides.first() {
        path.push("pre-FX volume");
        let why = if first["end"]
            .as_u64()
            .unwrap_or(0)
            .saturating_sub(first["start"].as_u64().unwrap_or(0))
            >= 192_000
        {
            "Compare the moved passage with the lines around it. Bypass the pre-FX envelope if the change is deliberate."
        } else {
            "Compare the isolated jump with the words on either side. Bypass the pre-FX envelope if the accent loses impact."
        };
        notes.push(format!("{} | {why}", span(first, clock)));
    }
    for (index, stage) in stages.iter().enumerate() {
        let (label, why) = match stage["role"].as_str() {
            Some("low_mid") => ("ReaEQ", eq_check(evidence, clock)),
            Some("tone") => ("ReaEQ tone", tone_check(&value["foundation"]["tone"])),
            Some("leveling") if evidence["response"].is_object() => ("ReaComp leveling", leveling_check(&evidence["response"], clock)),
            Some("leveling") => (
                "ReaComp leveling",
                format!(
                    "The 20th to 85th percentile spread is {} dB. Try compression to soften peaks. Bypass if phrases flatten.",
                    evidence["active_range_db"]
                ),
            ),
            Some("de_essing") if stage["wet_points"].is_array() => {
                let spans = rows(&evidence["response"]["deess_spans"]);
                let first = &spans[0];
                (
                    "ReaComp de-essing",
                    format!(
                        "Check {:.3}-{:.3} s first. Wet rises to {}% in {} selected consonants and returns to zero between them. The filtered detector turns down the whole voice. AA checks for separate peaks before adding leveling. Bypass if words lose clarity.",
                        first[0].as_f64().unwrap() / clock,
                        first[1].as_f64().unwrap() / clock,
                        if evidence["response"]["deess_cut_db"].is_number() {
                            100
                        } else {
                            25
                        },
                        spans.len()
                    ),
                )
            }
            Some("de_essing") => (
                "ReaComp de-essing",
                format!(
                    "{} high-frequency bursts suggest possible sibilance. The detector turns down the whole voice. Bypass if consonants blur.",
                    evidence["sibilant_events"]
                ),
            ),
            _ => continue,
        };
        path.push(label);
        notes.push(format!("Insert {} | {label} | {why}", index + 1));
    }
    if let Some(high) = evidence["response"]["leveling_below_gate_dbfs"].as_f64() {
        notes.push(format!(
            "Leveling | Skipped despite repeated peaks. The post-ride 85th percentile (about {high:.2} dBFS) fell below -36 dBFS. Listen to the peaks against the backing before adding compression."
        ));
    } else if let Some((peaks, minimum)) = leveling_count(&evidence["response"])
        && peaks == minimum - 1
        && !stages.iter().any(|s| s["role"] == "leveling")
    {
        notes.push(format!(
            "Leveling | {peaks} windows qualified, one short of the required {minimum}."
        ));
    } else if moves_enough(&evidence["response"]) == Some(false) && evidence["response"]["peak_windows"].as_u64() >= Some(3) {
        notes.push(format!(
            "Leveling | Skipped. The voice moves {} dB and finished records {} dB or more, so compression would flatten it.",
            evidence["response"]["post_ride_range_db"], evidence["response"]["typical_range_db"]
        ));
    }
    path.push("vocal fader");
    let backing = plan["instrumental_db"].as_f64().unwrap();
    let relative = plan["vocal_db"].as_f64().unwrap() - backing;
    if relative.abs() >= 0.005 {
        notes.push(format!(
            "Balance | Active passages suggest {relative:+.2} dB on the voice relative to the backing. Set the vocal fader to the backing value to undo only that change."
        ));
    }
    if backing < 0. {
        notes.push(
            "Headroom | Both tracks share a trim based on summed input peaks. Recheck peaks after FX before restoring any gain.".into(),
        );
    }
    if !sends.is_empty() {
        let returns = if sends.len() == 1 {
            "Vocal Room"
        } else {
            "Vocal Room and Vocal Echo in parallel"
        };
        path.push("post-fader sends");
        let why = if value["space"]["policy"] == "fixed" {
            "Fixed comparison levels."
        } else {
            "Backing level at the return time guides depth."
        };
        notes.push(format!(
            "{returns} | {why} Mute each return to check whether the next line sounds clearer."
        ));
        if value["space"]["policy"] == "adaptive" {
            let estimates = &value["space"]["evidence"];
            let gap = &estimates["room_gap"];
            if gap.is_object() {
                notes.push(format!(
                    "Vocal Room | Play through the pause at {} with the backing. Mute Room alone to check whether the tail stands out.",
                    span(gap, clock)
                ));
            }
            let entry = &estimates["echo_entry"];
            if sends.len() == 2 && entry.is_object() {
                notes.push(format!(
                    "Vocal Echo | Play the line around {:.3} s. A repeat could reach the phrase at {}. Mute Echo alone and check the first word.",
                    entry["source_start"].as_f64().unwrap() / clock,
                    span(entry, clock)
                ));
            }
        }
    }
    notes.insert(
        0,
        format!(
            "Proposed vocal path | {}. Treat these choices as provisional until checked in REAPER.",
            path.join(" -> ")
        ),
    );

    let observations = rows(&value["observations"]);
    let range = &evidence["response"]["deess_range"];
    let cues = observations.iter().filter(|event| event["kind"] == "possible_sibilance").count();
    if range.is_object() && cues > 0 {
        let outcome = deess_decision(plan, evidence, cues);
        notes.push(format!(
            "De-essing | Median active vocal {} dBFS. Minimum burst level {} dBFS. Lowest allowed threshold {} dB. {outcome}",
            range["vocal_median_db"], range["event_floor_db"], range["threshold_floor_db"]
        ));
    }
    // Prioritize distinct risks. Several similar events can otherwise hide a later issue.
    let mut checks = 0;
    for (kind, listen) in [
        ("possible_ambience", "Solo the gap for an existing tail before adding space."),
        ("sustained_lift", "Keep the lift if it carries the phrase."),
        ("low_vocal", "Check whether the words still recede with the backing."),
        ("possible_sibilance", "Compare the consonant with its neighboring vowel."),
        ("possible_masking", "Check the lyric with the backing, then solo."),
        ("sustained_brightness", "Check whether the bright vowel is intentional."),
    ] {
        // The insert already points to Wet. Keep the dry example in its own section.
        if kind == "possible_sibilance" && !rows(&evidence["response"]["deess_spans"]).is_empty() {
            continue;
        }
        if let Some(event) = observations.iter().chain(rows(&value["placement"])).find(|e| e["kind"] == kind) {
            notes.push(format!(
                "Check {} | {} cue | {listen}",
                span(event, clock),
                event["confidence"].as_str().unwrap()
            ));
            checks += 1;
            if checks == 3 {
                break;
            }
        }
    }
    notes
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn distinguish_deesser_limits_from_a_planned_threshold() {
        let mut value = json!({
            "plan":{"clock":48000,"vocal_db":0,"instrumental_db":0},
            "observations":[{"kind":"possible_sibilance","start":24000,"end":28800,"confidence":"tentative"}],
            "foundation":{"stages":[],"evidence":{"response":{"deess_range":{
                "vocal_median_db":-36.95,"event_floor_db":-54,"threshold_floor_db":-48
            }}}}
        });
        let text = summary(&value).join("\n");
        assert!(text.contains("-36.95 dBFS") && text.contains("-54 dBFS") && text.contains("-48 dB"));
        assert!(text.contains("No de-esser proposed") && !text.contains("ReaComp"));
        assert!(text.contains("Compare the consonant") && deess_note(&value, &value["observations"][0]).is_empty());
        value["foundation"]["evidence"]["deess_threshold_db"] = json!(-45);
        value["foundation"]["evidence"]["response"]["deess_spans"] = json!([[24480, 28320]]);
        value["foundation"]["stages"] = json!([{"role":"de_essing","wet_points":[[0,0]]}]);
        let text = summary(&value).join("\n");
        assert!(text.contains("ReaComp de-essing") && !text.contains("No de-esser proposed"));
    }

    #[test]
    fn explain_the_last_completed_deesser_check_without_proposing_a_partial_insert() {
        let mut plan = json!({"vocal":{"rate":22050},"clock":48000});
        let mut evidence = json!({"sibilant_events":2,"response":{}});
        assert!(deess_decision(&plan, &evidence, 8).contains("below 24 kHz"));
        plan["vocal"]["rate"] = json!(24000);
        assert!(deess_decision(&plan, &evidence, 8).contains("2 of 8 cues"));
        evidence["sibilant_events"] = json!(6);
        evidence["response"]["deess_candidates"] = json!(1);
        assert!(deess_decision(&plan, &evidence, 8).contains("1 of 6 bursts"));
        evidence["response"]["deess_candidates"] = json!(4);
        evidence["response"]["deess_above_threshold"] = json!(2);
        let text = deess_decision(&plan, &evidence, 8);
        assert!(text.contains("No de-esser proposed") && text.contains("2 of 4 candidates"));
        evidence["response"]["deess_above_threshold"] = json!(3);
        evidence["deess_threshold_db"] = json!(-32);
        evidence["response"]["deess_spans"] = json!([[24000, 27000], [72000, 75000], [120000, 123000]]);
        assert!(deess_decision(&plan, &evidence, 8).contains("0.500, 1.500, 2.500 s"));
        evidence["response"]["deess_above_threshold"] = json!(4);
        assert!(!deess_decision(&plan, &evidence, 8).contains("Exactly three"));
        evidence["response"]["deess_confirmed"] = json!(3);
        assert!(deess_decision(&plan, &evidence, 8).contains("Exactly three"));
        evidence["deess_threshold_db"] = Value::Null;
        evidence["response"]["deess_spans"] = json!([]);
        evidence["response"]["deess_confirmed"] = json!(1);
        let text = deess_decision(&plan, &evidence, 8);
        assert!(text.contains("No de-esser proposed") && text.contains("1 of 4 bursts") && text.contains("1 ms"));
    }

    #[test]
    fn dry_cue_must_overlap_wet_before_rounding() {
        let value = json!({"foundation":{"evidence":{"response":{"deess_spans":[[24000,28320],[28800,33000]]}}}});
        let mut cue = json!({"kind":"possible_sibilance","start":28320,"end":28800});
        assert!(deess_note(&value, &cue).contains("No de-essing"));
        cue["end"] = json!(28801);
        assert!(deess_note(&value, &cue).contains("overlaps"));
        cue["kind"] = json!("sustained_brightness");
        assert!(deess_note(&value, &cue).is_empty());
    }

    #[test]
    fn explain_why_repeated_peaks_can_still_skip_leveling() {
        let mut value = json!({
            "plan":{"clock":48000,"vocal_db":0,"instrumental_db":0},
            "foundation":{"stages":[],"evidence":{"response":{"leveling_below_gate_dbfs":-36.03}}}
        });
        let text = summary(&value).join("\n");
        assert!(text.contains("Skipped despite repeated peaks") && text.contains("-36.03 dBFS"));
        assert!(text.contains("below -36 dBFS") && !text.contains("ReaComp leveling"));
        value["foundation"]["evidence"]["response"] = json!({"peak_windows":0});
        assert!(!summary(&value).join("\n").contains("Skipped despite repeated peaks"));
    }

    #[test]
    fn leveling_explains_the_count_boundary_once_and_keeps_the_listening_cue() {
        for (active, minimum) in [(3, 3), (30, 3), (31, 4), (48, 5)] {
            let mut value = json!({
                "plan":{"clock":48000,"vocal_db":0,"instrumental_db":0},
                "foundation":{"stages":[],"evidence":{"response":{
                    "active_windows":active,"peak_windows":minimum-1,"post_ride_frames":active*100,
                    "post_ride_range_db":8,"first_peak_start":48000
                }}}
            });
            let text = summary(&value).join("\n");
            let skipped = format!("Leveling | {} windows qualified, one short of the required {minimum}.", minimum - 1);
            assert_eq!(text.matches(&skipped).count(), 1);
            assert!(!text.contains("ReaComp leveling"));

            value["foundation"]["stages"] = json!([{"role":"leveling"}]);
            let response = &mut value["foundation"]["evidence"]["response"];
            response["peak_windows"] = json!(minimum);
            response["estimated_crest_reduction_db"] = json!(0.44);
            let text = summary(&value).join("\n");
            let planned = format!("Exactly {minimum} windows qualified, the minimum for this audition.");
            assert_eq!(text.matches(&planned).count(), 1);
            assert!(!text.contains("Leveling |"));
            assert!(text.contains("Check 1.00-2.00 s") && text.contains("0.44 dB"));
        }
    }

    #[test]
    fn leveling_count_stays_quiet_outside_the_boundary_and_defers_to_low_input() {
        let mut value = json!({
            "plan":{"clock":48000,"vocal_db":0,"instrumental_db":0},
            "foundation":{"stages":[],"evidence":{"response":{
                "active_windows":48,"peak_windows":5,"post_ride_frames":4800,"post_ride_range_db":8,
                "leveling_below_gate_dbfs":-36.03
            }}}
        });
        let text = summary(&value).join("\n");
        assert!(text.contains("below -36 dBFS") && !text.contains("windows qualified"));
        for (active, peaks, frames, spread) in [
            (2, 2, 300, 8),
            (48, 3, 4800, 8),
            (48, 4, 299, 8),
            (48, 4, 4800, 4),
            (48, 5, 4800, 4),
            (48, 6, 4800, 8),
        ] {
            value["foundation"]["evidence"]["response"] = json!({
                "active_windows":active,"peak_windows":peaks,"post_ride_frames":frames,"post_ride_range_db":spread,
                "first_peak_start":48000,"estimated_crest_reduction_db":0.44
            });
            value["foundation"]["stages"] = if peaks == 6 { json!([{"role":"leveling"}]) } else { json!([]) };
            assert!(!summary(&value).join("\n").contains("windows qualified"));
        }
    }

    #[test]
    fn distinguish_post_ride_predictions_from_reaper_readback() {
        let value = json!({
            "plan":{"clock":48000,"vocal_db":0,"instrumental_db":0},
            "foundation":{"stages":[{"role":"leveling"}],"evidence":{
                "active_range_db":12,"response":{
                    "post_ride_range_db":9.54,"first_peak_start":48000,"estimated_crest_reduction_db":0.28
                }
            }}
        });
        let text = summary(&value).join("\n");
        assert!(text.contains("Check 1.00-2.00 s") && text.contains("9.54 dB"));
        assert!(text.contains("Estimated steady reduction") && text.contains("0.28 dB"));
        assert!(!text.contains("12 dB"));
        let mut focused = value;
        focused["foundation"]["evidence"]["response"]["leveling_check"] = json!({
            "peak":[46080,48000], "recovery":[50880,52800], "drop_db":9.54
        });
        let text = summary(&focused).join("\n");
        assert!(text.contains("0.96-1.00 s") && text.contains("1.06-1.10 s"));
        assert!(text.contains("dry level drops at least 9.54 dB") && text.contains("bypass only this insert"));
        assert!(text.contains("Estimated steady reduction") && !text.contains("Check 1.00-2.00 s"));
    }

    #[test]
    fn eq_check_leaves_missing_examples_out() {
        let mut evidence = json!({"low_mid_overlap_percent":18.4});
        let text = eq_check(&evidence, 48000.);
        assert!(text.contains("No sustained example") && text.contains("Bypass Band 2 first"));
        assert!(!text.contains("Check ") && !text.contains("masking"));
        evidence["eq_audition"] = json!({"overlap":[48000,72000],"control":null});
        let text = eq_check(&evidence, 48000.);
        assert!(text.contains("Check 1.00-1.50 s") && !text.contains("Check vowel body"));
    }

    #[test]
    fn explain_only_proposed_stages_and_separate_shared_trim() {
        let value = json!({
            "plan":{"clock":48000,"vocal_db":-2,"instrumental_db":-4,"rides":[{"start":57600,"end":67680}]},
            "foundation":{"stages":[{"role":"de_essing"}],"evidence":{"sibilant_events":4}},
            "space":{"policy":"fixed","returns":[{},{}]},
            "observations":[{"kind":"possible_sibilance","start":96000,"end":100800,"confidence":"tentative"}]
        });
        let text = summary(&value).join("\n");
        assert!(text.contains("pre-FX volume -> ReaComp de-essing -> vocal fader -> post-fader sends"));
        assert!(text.contains("Insert 1") && !text.contains("ReaEQ") && !text.contains("leveling"));
        assert!(text.contains("+2.00 dB") && text.contains("Headroom"));
        assert!(text.contains("Fixed comparison") && text.contains("Mute each return"));
        assert!(text.contains("1.200-1.410 s") && text.contains("2.000-2.100 s | tentative"));
    }
}
