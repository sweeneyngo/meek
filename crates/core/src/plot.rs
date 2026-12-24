use crate::compare::{Phrase, Report};
use crate::fmt::{signed, stamp};

const W: f64 = 960.0;
const H: f64 = 340.0;
const LEFT: f64 = 56.0;
const RIGHT: f64 = 96.0;
const TOP: f64 = 36.0;
const BOTTOM: f64 = 40.0;

/// The star, for the tab.
const ICON: &str = include_str!("../../../docs/logo/icon.svg");

const STYLE: &str = r#"
.viz-root { color-scheme: light; --surface-1:#ffffff; --surface-2:#f5f5f5; --text-primary:#191919; --text-secondary:#666666;
  --grid:#e6e6e6; --series-1:#257de0; --series-2:#f47230; font: 13px/1.4 system-ui, sans-serif; background: var(--surface-1);
  color: var(--text-primary); padding: 16px; max-width: 1000px; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .viz-root { color-scheme: dark; --surface-1:#191919;
  --surface-2:#232323; --text-primary:#efefef; --text-secondary:#9c9c9c; --grid:#333333; --series-1:#338ced; --series-2:#e76624; } }
:root[data-theme="dark"] .viz-root { color-scheme: dark; --surface-1:#191919; --surface-2:#232323; --text-primary:#efefef;
  --text-secondary:#9c9c9c; --grid:#333333; --series-1:#338ced; --series-2:#e76624; }
body { margin: 0; background: var(--surface-1); }
h1 { font-size: 16px; margin: 0 0 4px; } p { margin: 0 0 12px; color: var(--text-secondary); }
.legend { display: flex; gap: 16px; margin-bottom: 4px; color: var(--text-secondary); }
.legend span::before { content: ""; display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; background: var(--c); }
svg text { fill: var(--text-secondary); font-size: 11px; }
svg .label { fill: var(--text-primary); }
.tip { position: fixed; pointer-events: none; background: var(--surface-1); color: var(--text-primary); border: 1px solid var(--grid);
  border-radius: 6px; padding: 6px 8px; box-shadow: 0 2px 8px rgb(0 0 0 / .15); display: none; white-space: nowrap; }
table { border-collapse: collapse; margin-top: 8px; } td, th { padding: 2px 10px; text-align: right; } th { color: var(--text-secondary); font-weight: 500; }
"#;

const SCRIPT: &str = r#"
const tip = document.querySelector('.tip');
document.querySelectorAll('[data-tip]').forEach(el => {
  el.addEventListener('mousemove', e => { tip.innerHTML = el.dataset.tip; tip.style.display = 'block';
    tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; });
  el.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
});
"#;

pub fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#x27;")
}

pub fn timeline(name: &str, data: &Report) -> String {
    let (ph, secs) = (&data.phrases, &data.sections);
    let t_end = secs.iter().map(|s| s.end).chain(ph.iter().map(|p| p.end)).fold(1.0, f64::max);
    let mut values: Vec<f64> = ph.iter().flat_map(|p| [p.orig, p.yours]).collect();
    if values.is_empty() {
        values.push(0.0);
    }
    let lo = values.iter().copied().fold(f64::INFINITY, f64::min) - 1.0;
    let hi = values.iter().copied().fold(f64::NEG_INFINITY, f64::max) + 1.0;
    let x = |t: f64| LEFT + (W - LEFT - RIGHT) * t / t_end;
    let y = |v: f64| TOP + (H - TOP - BOTTOM) * (hi - v) / (hi - lo);
    let plot_h = H - TOP - BOTTOM;
    let mut svg: Vec<String> = Vec::new();
    for (i, s) in secs.iter().enumerate() {
        let width = x(s.end) - x(s.start);
        if i % 2 == 1 {
            svg.push(format!(
                r#"<rect x="{:.1}" y="{TOP}" width="{width:.1}" height="{plot_h}" fill="var(--surface-2)"/>"#,
                x(s.start)
            ));
        }
        if width >= 7.0 * s.name.chars().count() as f64 + 8.0 {
            svg.push(format!(
                r#"<text x="{:.1}" y="{}" class="label">{}</text>"#,
                x(s.start) + 4.0,
                TOP - 8.0,
                escape(&s.name)
            ));
        }
    }
    let step = ((hi - lo) / 5.0).round_ties_even().max(1.0) as i64;
    for v in (lo.ceil() as i64)..=(hi.floor() as i64) {
        if v.rem_euclid(step) == 0 {
            let yv = y(v as f64);
            svg.push(format!(
                r#"<line x1="{LEFT}" x2="{}" y1="{yv:.1}" y2="{yv:.1}" stroke="var(--grid)"/>"#,
                W - RIGHT
            ));
            svg.push(format!(
                r#"<text x="{}" y="{:.1}" text-anchor="end">{v:+}</text>"#,
                LEFT - 8.0,
                yv + 4.0
            ));
        }
    }
    for t in (0..=t_end as i64).step_by(30) {
        let label = stamp(t as f64);
        svg.push(format!(
            r#"<text x="{:.1}" y="{}" text-anchor="middle">{}</text>"#,
            x(t as f64),
            H - BOTTOM + 18.0,
            &label[..label.len() - 2]
        ));
    }
    svg.push(format!(r#"<text x="{LEFT}" y="{}">time</text>"#, H - 6.0));
    let mut ends = ph.last().map(|p| (y(p.orig), y(p.yours)));
    if let Some((o, u)) = ends {
        if (o - u).abs() < 14.0 {
            let (mid, up) = ((o + u) / 2.0, if o >= u { 1.0 } else { -1.0 });
            ends = Some((mid + 7.0 * up, mid - 7.0 * up));
        }
    }
    type Value = fn(&Phrase) -> f64;
    let series: [(Value, &str, &str); 2] = [
        (|p| p.orig, "var(--series-1)", "original"),
        (|p| p.yours, "var(--series-2)", "yours"),
    ];
    for (n, (value, color, label)) in series.iter().enumerate() {
        let pts: Vec<(f64, f64)> = ph.iter().map(|p| (x((p.start + p.end) / 2.0), y(value(p)))).collect();
        if let (Some(last), Some((o, u))) = (pts.last(), ends) {
            let points = pts.iter().map(|(a, b)| format!("{a:.1},{b:.1}")).collect::<Vec<_>>().join(" ");
            svg.push(format!(
                r#"<polyline points="{points}" fill="none" stroke="{color}" stroke-width="2" stroke-linejoin="round"/>"#
            ));
            let end_y = if n == 0 { o } else { u };
            svg.push(format!(
                r#"<text x="{:.1}" y="{:.1}" class="label">{label}</text>"#,
                last.0 + 10.0,
                end_y + 4.0
            ));
        }
        for (a, b) in &pts {
            svg.push(format!(
                r#"<circle cx="{a:.1}" cy="{b:.1}" r="4" fill="{color}" stroke="var(--surface-1)" stroke-width="2"/>"#
            ));
        }
    }
    for p in ph {
        let (a, b) = (x(p.start), x(p.end));
        let mid = (p.start + p.end) / 2.0;
        let sec = secs.iter().find(|s| s.start <= mid && mid < s.end).map_or("", |s| s.name.as_str());
        let tip = format!(
            "{} {}-{}<br>original {} dB<br>yours {} dB<br>ride {} dB",
            escape(sec),
            stamp(p.start),
            stamp(p.end),
            signed(p.orig, 1),
            signed(p.yours, 1),
            signed(p.orig - p.yours, 1)
        );
        svg.push(format!(
            r#"<rect x="{a:.1}" y="{TOP}" width="{:.1}" height="{plot_h}" fill="transparent" data-tip="{}"/>"#,
            (b - a).max(6.0),
            escape(&tip)
        ));
    }
    let rows: String = ph
        .iter()
        .map(|p| {
            format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>",
                stamp(p.start),
                signed(p.orig, 1),
                signed(p.yours, 1),
                signed(p.orig - p.yours, 1)
            )
        })
        .collect();
    let sections: Vec<serde_json::Value> = secs
        .iter()
        .map(|s| serde_json::json!({ "start": s.start, "end": s.end, "name": s.name }))
        .collect();
    let blob = serde_json::json!({ "phrases": ph, "sections": sections, "level_change": -data.level });
    let json = escape(&blob.to_string());
    let name = escape(name);
    let change = signed(-data.level, 1);
    let svg = svg.concat();
    let icon = ICON.trim_end().replace('#', "%23").replace('"', "'");
    format!(
        r#"<!doctype html><html><head><meta charset="utf-8"><title>meek: {name}</title><link rel="icon" href="data:image/svg+xml,{icon}"><style>{STYLE}</style></head>
<body><div class="viz-root">
<h1>Vocal level against the instrumental, phrase by phrase: {name}</h1>
<p>dB of vocal above (+) or below (−) the inst. Yours is shown after the {change} dB static level change, so any gap left is a ride.</p>
<div class="legend"><span style="--c:var(--series-1)">original</span><span style="--c:var(--series-2)">yours</span></div>
<svg viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="Per-phrase vocal level against the instrumental, original and yours">{svg}</svg>
<details><summary>Table</summary><table><tr><th>phrase</th><th>original</th><th>yours</th><th>ride</th></tr>{rows}</table></details>
<div class="tip"></div></div>
<script>{SCRIPT}</script>
<script type="application/json" id="data">{json}</script></body></html>"#
    )
}
