//! Temporary: times the subtraction before and after, on the same machine. Goes before this is merged.
#![allow(clippy::all, dead_code, unused_imports)]
mod common;
mod stats {
    pub use meek_core::stats::*;
}
#[path = "old/dsp.rs"]
mod old;

use std::io::Write;

use common::*;

#[test]
fn numbers() {
    let (inst, voice) = looped(240);
    let full = mix(&inst, &voice);
    let (was_full, was_inst) = (old::Audio(full.0.clone()), old::Audio(inst.0.clone()));
    for run in 0..4 {
        let start = std::time::Instant::now();
        std::hint::black_box(old::subtract(&was_full, &was_inst));
        let was = start.elapsed().as_secs_f64();
        let start = std::time::Instant::now();
        std::hint::black_box(meek_core::dsp::subtract(&full, &inst));
        let now = start.elapsed().as_secs_f64();
        writeln!(std::io::stderr(), "NUMBERS 4 min, run {run}: before {was:.2} s, after {now:.2} s").expect("stderr");
    }
}
