//! A recipe worked out by one version of core, then really applied and checked by the same version.
use realfft::RealFftPlanner;

fn convolve(x: &[f64], ir: &[f32]) -> Vec<f64> {
    let size = (x.len() + ir.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &mut dyn Iterator<Item = f64>| {
        let mut buf: Vec<f64> = v.collect();
        buf.resize(size, 0.0);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("fft");
        out
    };
    let (a, b) = (spectrum(&mut x.iter().copied()), spectrum(&mut ir.iter().map(|&v| f64::from(v))));
    let mut prod: Vec<_> = a.iter().zip(&b).map(|(a, b)| a * b).collect();
    prod[0].im = 0.0;
    prod[size / 2].im = 0.0;
    let mut out = vec![0.0; size];
    inv.process(&mut prod, &mut out).expect("ifft");
    out[..x.len()].iter().map(|v| v / size as f64).collect()
}

macro_rules! kitchen {
    ($name:ident, $core:ident) => {
        pub mod $name {
            use super::convolve;
            use crate::common;
            use $core::align::separate;
            use $core::compare::{Report, analyse};
            use $core::dsp::{Audio, SR};
            use $core::features::{Profile, Track, profile, track};
            use $core::mixer::{Checked, Rig, Settings, impulse};

            type Ours = meek_core::dsp::Audio;

            fn here(x: &Ours) -> Audio {
                Audio(x.0.clone())
            }

            fn ride(x: &Ours, moves: &[[f64; 3]]) -> Ours {
                let gain = |i: usize| {
                    let t = i as f64 / SR as f64;
                    let db = moves.iter().rev().find(|m| m[0] <= t && t < m[1]).map_or(0.0, |m| m[2]);
                    10f64.powf(db / 20.0) as f32
                };
                meek_core::dsp::Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
            }

            /// Puts the vocal through real effects, the way the page plays them.
            pub fn render(x: &Ours, s: &Settings) -> Ours {
                let bands: Vec<meek_core::compare::Band> = s
                    .eq
                    .iter()
                    .map(|b| meek_core::compare::Band {
                        kind: match b.kind.name() {
                            n if n == meek_core::compare::Kind::Bell.name() => meek_core::compare::Kind::Bell,
                            n if n == meek_core::compare::Kind::HighShelf.name() => meek_core::compare::Kind::HighShelf,
                            _ => meek_core::compare::Kind::LowShelf,
                        },
                        freq: b.freq,
                        gain: b.gain,
                        bw: b.bw,
                    })
                    .collect();
                let mut dry = common::eq(x, &bands);
                if let Some(c) = &s.comp {
                    dry = common::compress(&dry, c.threshold, c.ratio);
                }
                dry = common::scale(&ride(&dry, &s.moves), s.level);
                let mut out = s.delay.as_ref().map_or_else(
                    || dry.clone(),
                    |d| {
                        let step = (d.ms / 1000.0 * SR as f64) as usize;
                        let [level, again] = [d.level, d.feedback].map(|v| 10f64.powf(v / 20.0));
                        meek_core::dsp::Audio(dry.0.clone().map(|ch| {
                            let mut wet = vec![0.0; ch.len()];
                            for s in step..ch.len() {
                                wet[s] = level * f64::from(ch[s - step]) + again * wet[s - step];
                            }
                            ch.iter().zip(&wet).map(|(&d, w)| (f64::from(d) + w) as f32).collect()
                        }))
                    },
                );
                if let Some(room) = &s.room {
                    let mono: Vec<f64> = dry.0[0].iter().zip(&dry.0[1]).map(|(l, r)| f64::from(l + r) / 2.0).collect();
                    let g = 10f64.powf(room.send / 20.0);
                    for (ch, ir) in out.0.iter_mut().zip(impulse(room)) {
                        ch.iter_mut().zip(convolve(&mono, &ir)).for_each(|(o, w)| *o += (g * w) as f32);
                    }
                }
                out
            }

            pub struct Case {
                pub it: Track,
                pub reference: Profile,
                pub vocal: Ours,
                pub rig: Rig,
            }

            /// `full` and `off` are what meek gets of the original, `yours` is your vocal in time with `off`.
            pub fn case(full: &Ours, off: &Ours, yours: &Ours) -> Result<Case, String> {
                let off = here(off);
                let it = track(&off, false);
                let s = separate(&here(full), &off, &it)?;
                let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None)?;
                let checked = Checked { bleed: -120.0, bleed_bands: vec![-120.0; 24], lag_ms: 0.0, corr: 1.0 };
                let v = here(yours);
                let rig = Rig::new(&v, track(&v, true), it.clone(), s.track.k, reference.clone(), checked);
                Ok(Case { it, reference, vocal: yours.clone(), rig })
            }

            impl Case {
                pub fn check(&self, s: &Settings) -> Result<Report, String> {
                    let heard = track(&here(&render(&self.vocal, s)), true);
                    let yours = profile(&heard, &self.it, -120.0, None, Some(self.reference.spans.clone()))?;
                    Ok(analyse(&self.reference, &yours, None, 0, 0.0, 1.0))
                }

                /// decay, send, mistakes left by the recipe, bands left, what is left in words, what the original's reverb reads
                pub fn cook(&self) -> Result<String, String> {
                    let recipe = self.rig.targets()?;
                    let real = self.check(&recipe)?;
                    let left = crate::versions::$name::asks(&real);
                    let bands = real.tone.fit.iter().flat_map(|f| &f.bands).count();
                    let (decay, send) = recipe.room.as_ref().map_or((f64::NAN, f64::NAN), |r| (r.decay, r.send));
                    let s = &self.reference.space;
                    Ok(format!(
                        "{decay:.2}\t{send:.1}\t{}\t{bands}\t{}\trt60 {:.2} early {:.1} floor {:.1} width {:.1} eq {}",
                        left.len(),
                        left.join(", "),
                        s.tail_rt60,
                        s.tail_early,
                        s.tail_floor,
                        self.reference.width,
                        recipe.eq.len()
                    ))
                }
            }
        }
    };
}

kitchen!(old, meek_old);
kitchen!(draft, meek_draft);
kitchen!(exp, meek_exp);
kitchen!(new, meek_core);
