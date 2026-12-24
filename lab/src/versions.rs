//! The same work, done by every version of core.
use meek_core::dsp::Audio;

macro_rules! version {
    ($name:ident, $core:ident, $sub:expr) => {
        pub mod $name {
            use $core::align::separate;
            use $core::compare::{Report, Status, analyse};
            use $core::dsp;
            use $core::features::{Profile, Track, profile, track};

            pub fn here(x: &super::Audio) -> dsp::Audio {
                dsp::Audio(x.0.clone())
            }

            pub fn subtract(full: &super::Audio, inst: &super::Audio) -> super::Audio {
                let f: fn(&dsp::Audio, &dsp::Audio) -> dsp::Audio = $sub;
                super::Audio(f(&here(full), &here(inst)).0)
            }

            pub struct Got {
                pub vocal: super::Audio,
                pub track: Track,
                pub it: Track,
                pub bleed: f64,
                pub bands: Vec<f64>,
                pub reference: Result<Profile, String>,
            }

            pub fn separated(full: &super::Audio, off: &super::Audio) -> Result<Got, String> {
                let (full, off) = (here(full), here(off));
                let it = track(&off, false);
                let s = separate(&full, &off, &it)?;
                let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands.clone()), None);
                Ok(Got { vocal: super::Audio(s.vocal.0), track: s.track, it, bleed: s.bleed_db, bands: s.bleed_bands, reference })
            }

            /// The same for a voice that is given to meek by itself, as the singer's own track.
            pub fn given(vocal: &super::Audio, off: &super::Audio) -> Result<Got, String> {
                let (vocal, off) = (here(vocal), here(off));
                let (it, own) = (track(&off, false), track(&vocal, true));
                let reference = profile(&own, &it, -120.0, None, None);
                Ok(Got { vocal: super::Audio(vocal.0), track: own, it, bleed: -120.0, bands: Vec::new(), reference })
            }

            impl Got {
                /// What meek says about a perfect copy of the vocal.
                pub fn report_on(&self, copy: &super::Audio) -> Result<(Report, Profile), String> {
                    let reference = self.reference.clone()?;
                    let yours = profile(&track(&here(copy), true), &self.it, -120.0, None, Some(reference.spans.clone()))?;
                    Ok((analyse(&reference, &yours, None, 0, 0.0, 1.0), yours))
                }
            }

            /// Everything a report still asks for.
            pub fn asks(r: &Report) -> Vec<String> {
                let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status == Status::Fix);
                let mut out: Vec<String> = rows.map(|x| format!("{} {:+.1}", x.key, x.diff)).collect();
                if r.delay.status == Status::Fix {
                    out.push(format!("delay: {}", r.delay.advice));
                }
                out.extend(r.sections.iter().filter(|x| x.status == Status::Fix).map(|x| format!("section {} {:+.1}", x.name, x.diff)));
                out.extend(r.rides.iter().map(|x| format!("ride at {:.0} s {:+.1}", x.start, x.db)));
                let bands = r.tone.fit.iter().flat_map(|f| &f.bands);
                out.extend(bands.map(|b| format!("{} {:.0} Hz {:+.1}", b.kind.name(), b.freq, b.gain)));
                out
            }

            /// How far off every reading is that meek gives, and the tone in all the bands it compares.
            pub fn values(r: &Report) -> Vec<String> {
                let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status != Status::Unknown && x.diff.is_finite());
                let mut out: Vec<String> = rows.map(|x| format!("{}={:.3}", x.key, x.diff)).collect();
                if let Some(f) = &r.tone.fit {
                    let off = f.by_band.iter().map(|b| b[1] * b[1]).sum::<f64>() / f.by_band.len() as f64;
                    out.push(format!("tone={:.3}", off.sqrt()));
                    out.push(format!("bands={}", f.by_band.len()));
                    out.extend(f.by_band.iter().map(|b| format!("hz{:.0}={:.3}", b[0], b[1])));
                }
                out
            }

            pub fn unknown(r: &Report) -> Vec<String> {
                let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status == Status::Unknown);
                let mut out: Vec<String> = rows.map(|x| x.key.to_string()).collect();
                if r.delay.status == Status::Unknown {
                    out.push("delay".into());
                }
                out
            }
        }
    };
}

version!(old, meek_old, |f, i| meek_old::dsp::subtract(f, i));
version!(draft, meek_draft, |f, i| meek_draft::dsp::subtract(f, i).0);
version!(exp, meek_exp, |f, i| meek_exp::dsp::subtract(f, i).0);
version!(new, meek_core, |f, i| meek_core::dsp::subtract(f, i).0);
version!(left, meek_left, |f, i| meek_left::dsp::subtract(f, i).0);
