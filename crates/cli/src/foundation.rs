use meek_core::prepare::Foundation;
use serde::Serialize;

#[derive(Serialize)]
pub(super) struct Stage {
    pub role: &'static str,
    pub effect: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    eq_band: Option<EqBand>,
    pub controls: Vec<Control>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub wet_points: Vec<(usize, f64)>,
}

#[derive(Serialize)]
struct EqBand {
    index: usize,
    #[serde(rename = "type")]
    kind: usize,
    enabled: bool,
}

#[derive(Serialize)]
pub(super) struct Control {
    index: usize,
    label: &'static str,
    value: f64,
    unit: &'static str,
}

fn control(index: usize, label: &'static str, value: f64, unit: &'static str) -> Control {
    Control { index, label, value, unit }
}

pub(super) fn stages(f: &Foundation) -> Vec<Stage> {
    let mut stages = vec![];
    if let Some(db) = f.eq_gain_db {
        stages.push(Stage {
            role: "low_mid",
            effect: "ReaEQ",
            eq_band: Some(EqBand {
                index: 1,
                kind: 8,
                enabled: true,
            }),
            wet_points: vec![],
            controls: vec![
                control(3, "Freq-Band 2", 350., "Hz"),
                control(4, "Gain-Band 2", db, "dB"),
                control(5, "BW-Band 2", 1., "octaves"),
            ],
        });
    }
    let response = f.response.as_ref();
    let leveling = response.and_then(|x| x.leveling_ratio).unwrap_or(2.);
    let deess = response.and_then(|x| x.deess_ratio).unwrap_or(1.35);
    for (role, threshold, ratio, attack, release, rms, low, high) in [
        ("leveling", f.leveling_threshold_db, leveling, 18., 125., 5., 0., 20000.),
        ("de_essing", f.deess_threshold_db, deess, 0.5, 35., 2., 5000., 10000.),
    ] {
        if let Some(db) = threshold {
            let mut wet_points = vec![];
            if let ("de_essing", Some(response)) = (role, response) {
                // Crossfade only the interior of each selected consonant.
                // This is the REAPER Wet control, separate from ReaComp's dry and wet output gains.
                if response.deess_spans.is_empty() {
                    continue;
                }
                wet_points.push((0, 0.));
                for &[a, z] in &response.deess_spans {
                    wet_points.extend([(a, 0.), (a + 240, 0.25), (z - 240, 0.25), (z, 0.)]);
                }
            }
            stages.push(Stage {
                role,
                wet_points,
                effect: "ReaComp",
                eq_band: None,
                controls: vec![
                    control(0, "Threshold", db, "dB"),
                    control(1, "Ratio", ratio, ":1"),
                    control(2, "Attack", attack, "ms"),
                    control(3, "Release", release, "ms"),
                    control(6, "Lowpass", high, "Hz"),
                    control(7, "Hipass", low, "Hz"),
                    control(13, "RMS size", rms, "ms"),
                    control(15, "Auto Make Up Gain", 0., "off"),
                ],
            });
        }
    }
    stages
}

// Labels and effects are internal constants. No user text is interpolated.
pub(super) fn script(stages: &[Stage]) -> String {
    let mut out = String::from("local chain={\n");
    for stage in stages {
        out.push_str(&format!("{{'{}','{}',{{", stage.role, stage.effect));
        for c in &stage.controls {
            out.push_str(&format!("{{{},'{}',{}}},", c.index, c.label, c.value));
        }
        out.push('}');
        if !stage.wet_points.is_empty() {
            out.push_str(",{");
            for &(sample, value) in &stage.wet_points {
                out.push_str(&format!("{{{sample},{value}}},"));
            }
            out.push('}');
        }
        out.push_str("},\n");
    }
    out.push_str("}\n");
    out.push_str(include_str!("eq.lua"));
    out.push_str(include_str!("foundation.lua"));
    out
}

#[derive(Serialize)]
pub(super) struct Return {
    effect: &'static str,
    send_db: f64,
    summary: String,
    controls: Vec<Control>,
}

pub(super) fn returns(ms: f64, room_db: f64, echo_db: Option<f64>) -> Vec<Return> {
    let mut routes = vec![Return {
        effect: "ReaVerbate",
        send_db: room_db,
        summary: "25 ms pre-delay, room 35, damping 65, 200-7500 Hz".into(),
        controls: vec![
            control(2, "Room size", 35., "%"),
            control(3, "Dampening", 65., "%"),
            control(4, "Width", 1., ""),
            control(5, "Delay", 25., "ms"),
            control(6, "Lowpass", 7500., "Hz"),
            control(7, "Hipass", 200., "Hz"),
        ],
    }];
    if let Some(send_db) = echo_db {
        routes.push(Return {
            effect: "ReaDelay",
            send_db,
            summary: format!("{ms} ms, single tap, 250-5500 Hz"),
            controls: vec![
                control(3, "1: Length (time)", ms, "ms"),
                control(4, "1: Length (musical)", 0., ""),
                control(6, "1: Lowpass", 5500., "Hz"),
                control(7, "1: Hipass", 250., "Hz"),
            ],
        });
    }
    routes
}

pub(super) fn space_script(routes: &[Return]) -> String {
    let mut out = String::from("local returns={\n");
    for route in routes {
        out.push_str(&format!("{{'{}',{},{{", route.effect, route.send_db));
        for c in &route.controls {
            out.push_str(&format!("{{{},'{}',{}}},", c.index, c.label, c.value));
        }
        out.push_str("}},\n");
    }
    out.push_str("}\n");
    out.push_str(include_str!("space.lua"));
    out
}

// Recheck the approved host control names when reading a saved project.
// Only constant labels from this module enter the generated script.
pub(super) fn labels(stages: &[Stage], sends: &[Return]) -> String {
    let mut out = String::from(include_str!("eq.lua"));
    out.push_str("local labels={}\n");
    for (effect, controls) in stages
        .iter()
        .map(|s| (s.effect, &s.controls))
        .chain(sends.iter().map(|r| (r.effect, &r.controls)))
    {
        // Two stages can share an effect and use different controls.
        out.push_str(&format!("labels.{effect}=labels.{effect} or {{}}\n"));
        for c in controls {
            out.push_str(&format!("labels.{effect}[{}]='{}'\n", c.index, c.label));
        }
    }
    out
}

pub(super) fn tone(tone: &meek_core::prepare::Tone) -> Option<Stage> {
    (tone.low_gain_db < 0. || tone.bell_gain_db > 0. || tone.shelf_gain_db > 0.).then(|| Stage {
        role: "tone",
        effect: "ReaEQ",
        eq_band: Some(EqBand {
            index: 3,
            kind: 1,
            enabled: true,
        }),
        wet_points: vec![],
        controls: vec![
            control(0, "Freq-Low Shelf", tone.low_hz, "Hz"),
            control(1, "Gain-Low Shelf", tone.low_gain_db, "dB"),
            control(2, "BW-Low Shelf", 0.8, "octaves"),
            control(3, "Freq-Band 2", tone.bell_hz, "Hz"),
            control(4, "Gain-Band 2", tone.bell_gain_db, "dB"),
            control(5, "BW-Band 2", tone.bell_octaves, "octaves"),
            control(9, "Freq-High Shelf 4", tone.shelf_hz, "Hz"),
            control(10, "Gain-High Shelf 4", tone.shelf_gain_db, "dB"),
            control(11, "BW-High Shelf 4", 0.8, "octaves"),
            control(15, "Global Gain", tone.trim_db, "dB"),
        ],
    })
}
