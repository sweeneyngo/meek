use meek_core::{
    dsp::{Audio, SR},
    prepare::{MixPlan, Source, plan},
};
fn signal(gain: f64) -> Audio {
    let mut x = Audio::zeros(SR * 3);
    for i in SR / 2..SR * 3 {
        let y = (gain * (std::f64::consts::TAU * 300. * i as f64 / SR as f64).sin()) as f32;
        for ch in &mut x.0 {
            ch[i] = y
        }
    }
    x
}
fn measure(v: &Audio, b: &Audio) -> MixPlan {
    let src = Source {
        rate: SR,
        frames: 3 * SR,
        channels: 2,
    };
    plan(v, b, src.clone(), src, false).unwrap()
}
#[test]
fn clean_and_scaled() {
    let voice = signal(0.08);
    let bed = signal(0.1);
    let base = measure(&voice, &bed);
    let loud = measure(&signal(0.08 * 10f64.powf(0.3)), &bed);
    assert!((loud.vocal_db - base.vocal_db + 6.).abs() < 0.02);
    assert!(base.vocal_db > 0. && loud.vocal_db < 0.);
    assert!(base.rides.is_empty());
    assert_eq!(base.phrases, measure(&voice, &signal(0.8)).phrases);
    assert_eq!(base.phrases.len(), 1);
    assert!(base.phrases[0][0].abs_diff(SR / 2) < SR / 25);
    let clean = measure(&voice, &voice);
    assert_eq!((clean.vocal_db, clean.instrumental_db), (0., 0.));
    let silent = measure(&signal(0.), &bed);
    assert!(silent.phrases.is_empty() && silent.rides.is_empty() && silent.vocal_db == 0.);
    let hot = measure(&signal(0.8), &signal(0.8));
    assert!(1.6 * 10f64.powf(hot.vocal_db / 20.) <= 10f64.powf(-1. / 20.));
    let mut copy: MixPlan = serde_json::from_str(&serde_json::to_string(&base).unwrap()).unwrap();
    assert_eq!(copy, base);
    copy.schema = 2;
    assert!(copy.validate().is_err());
}
#[test]
fn isolated_jump_only() {
    let bed = signal(0.08);
    let lift = |n: usize| {
        let mut voice = bed.clone();
        for ch in &mut voice.0 {
            for x in &mut ch[SR..SR + n] {
                *x *= 3.
            }
        }
        measure(&voice, &bed)
    };
    assert!(lift(SR).rides.is_empty());
    let mut p = lift(SR / 5);
    assert_eq!(p.rides.len(), 1);
    assert_eq!(p.rides[0].gain_db, -3.);
    p.rides[0].end = p.rides[0].start;
    assert!(p.validate().is_err());
}

#[test]
fn schema_one_examples() {
    for raw in [include_str!("plans/neutral.json"), include_str!("plans/adjusted.json")] {
        let p: MixPlan = serde_json::from_str(raw).unwrap();
        p.validate().unwrap();
        assert_eq!(serde_json::to_string_pretty(&p).unwrap(), raw.replace("\r\n", "\n"));
        let mut bad = serde_json::to_value(&p).unwrap();
        bad["actions"][1]["id"] = bad["actions"][0]["id"].clone();
        assert!(serde_json::from_value::<MixPlan>(bad).unwrap().validate().is_err());
    }
}
