use meek_core::{
    align::locate,
    dsp::{Audio, SR},
};

/// Noise that never repeats, so only one place is right.
fn music(seconds: usize) -> Audio {
    let mut seed = 7_u32;
    let mut low = 0.;
    let side = (0..seconds * SR).map(|_| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        low += 0.2 * ((seed >> 16) as f32 / 65536. - 0.5 - low);
        low
    });
    let side: Vec<f32> = side.collect();
    Audio([side.clone(), side])
}

#[test]
fn a_part_of_a_mix_is_found_under_a_loud_voice() {
    let inst = music(20);
    let voice = |i: usize| if i / (SR / 3) % 3 == 0 { 0. } else { 0.4 * (0.04 * i as f32).sin() };
    for (at, polarity) in [(0, 1.), (12 * SR + 1237, 1.), (12 * SR + 1237, -1.)] {
        let cut = |c: &Vec<f32>| (0..6 * SR).map(|i| polarity * c[at + i] + voice(i)).collect::<Vec<_>>();
        let mix = Audio([cut(&inst.0[0]), cut(&inst.0[1])]);
        assert_eq!(locate(&inst, &mix), at as isize);
    }
    // A mix that starts before the instrumental does.
    let mut early = vec![0.; 5000];
    early.extend(&inst.0[0]);
    assert_eq!(locate(&inst, &Audio([early.clone(), early])), -5000);
}
