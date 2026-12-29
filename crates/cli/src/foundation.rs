use meek_core::prepare::Foundation;
use serde::Serialize;

#[derive(Serialize)]
pub(super) struct Stage {
    pub role: &'static str,
    pub effect: &'static str,
    pub controls: Vec<Control>,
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
            controls: vec![
                control(3, "Freq-Band 2", 350., "Hz"),
                control(4, "Gain-Band 2", db, "dB"),
                control(5, "BW-Band 2", 1., "octaves"),
            ],
        });
    }
    for (role, threshold, ratio, attack, release, rms, low, high) in [
        ("leveling", f.leveling_threshold_db, 2., 18., 125., 5., 0., 20000.),
        ("de_essing", f.deess_threshold_db, 1.35, 0.5, 35., 2., 5000., 10000.),
    ] {
        if let Some(db) = threshold {
            stages.push(Stage {
                role,
                effect: "ReaComp",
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
        out.push_str("}},\n");
    }
    out.push_str("}\n");
    out.push_str(include_str!("foundation.lua"));
    out
}
