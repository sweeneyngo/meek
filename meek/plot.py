import html
import json
import math

W, H = 960, 340
LEFT, RIGHT, TOP, BOTTOM = 56, 96, 36, 40

STYLE = """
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
"""

SCRIPT = """
const tip = document.querySelector('.tip');
document.querySelectorAll('[data-tip]').forEach(el => {
  el.addEventListener('mousemove', e => { tip.innerHTML = el.dataset.tip; tip.style.display = 'block';
    tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; });
  el.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
});
"""


def stamp(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:04.1f}"


def timeline(name: str, data: dict) -> str:
    ph, secs = data["phrases"], data["sections"]
    t_end = max([s["end"] for s in secs] + [p["end"] for p in ph] + [1.0])
    values = [p[k] for p in ph for k in ("orig", "yours")] or [0.0]
    lo, hi = min(values) - 1, max(values) + 1
    x = lambda t: LEFT + (W - LEFT - RIGHT) * t / t_end
    y = lambda v: TOP + (H - TOP - BOTTOM) * (hi - v) / (hi - lo)
    svg = []
    for i, s in enumerate(secs):
        if i % 2:
            svg.append(f'<rect x="{x(s["start"]):.1f}" y="{TOP}" width="{x(s["end"]) - x(s["start"]):.1f}" height="{H - TOP - BOTTOM}" fill="var(--surface-2)"/>')
        if x(s["end"]) - x(s["start"]) >= 7 * len(s["name"]) + 8:
            svg.append(f'<text x="{x(s["start"]) + 4:.1f}" y="{TOP - 8}" class="label">{html.escape(s["name"])}</text>')
    step = max(1, round((hi - lo) / 5))
    for v in range(math.ceil(lo), math.floor(hi) + 1):
        if v % step == 0:
            svg.append(f'<line x1="{LEFT}" x2="{W - RIGHT}" y1="{y(v):.1f}" y2="{y(v):.1f}" stroke="var(--grid)"/>')
            svg.append(f'<text x="{LEFT - 8}" y="{y(v) + 4:.1f}" text-anchor="end">{v:+d}</text>')
    for t in range(0, int(t_end) + 1, 30):
        svg.append(f'<text x="{x(t):.1f}" y="{H - BOTTOM + 18}" text-anchor="middle">{stamp(t)[:-2]}</text>')
    svg.append(f'<text x="{LEFT}" y="{H - 6}">time</text>')
    ends = {key: y(ph[-1][key]) for key in ("orig", "yours")} if ph else {}
    if ph and abs(ends["orig"] - ends["yours"]) < 14:
        mid, up = (ends["orig"] + ends["yours"]) / 2, 1 if ends["orig"] >= ends["yours"] else -1
        ends = {"orig": mid + 7 * up, "yours": mid - 7 * up}
    for key, color, label in (("orig", "var(--series-1)", "original"), ("yours", "var(--series-2)", "yours")):
        pts = [(x((p["start"] + p["end"]) / 2), y(p[key])) for p in ph]
        if pts:
            svg.append(f'<polyline points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in pts)}" fill="none" stroke="{color}" stroke-width="2" stroke-linejoin="round"/>')
            svg.append(f'<text x="{pts[-1][0] + 10:.1f}" y="{ends[key] + 4:.1f}" class="label">{label}</text>')
        for (a, b), p in zip(pts, ph):
            svg.append(f'<circle cx="{a:.1f}" cy="{b:.1f}" r="4" fill="{color}" stroke="var(--surface-1)" stroke-width="2"/>')
    for p in ph:
        a, b = x(p["start"]), x(p["end"])
        ride = p["orig"] - p["yours"]
        sec = next((s["name"] for s in secs if s["start"] <= (p["start"] + p["end"]) / 2 < s["end"]), "")
        tip = f"{html.escape(sec)} {stamp(p['start'])}-{stamp(p['end'])}<br>original {p['orig']:+.1f} dB<br>yours {p['yours']:+.1f} dB<br>ride {ride:+.1f} dB"
        svg.append(f'<rect x="{a:.1f}" y="{TOP}" width="{max(b - a, 6):.1f}" height="{H - TOP - BOTTOM}" fill="transparent" data-tip="{html.escape(tip)}"/>')
    rows = "".join(f"<tr><td>{stamp(p['start'])}</td><td>{p['orig']:+.1f}</td><td>{p['yours']:+.1f}</td><td>{p['orig'] - p['yours']:+.1f}</td></tr>" for p in ph)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>meek: {html.escape(name)}</title><style>{STYLE}</style></head>
<body><div class="viz-root">
<h1>Vocal level against the instrumental, phrase by phrase: {html.escape(name)}</h1>
<p>dB of vocal above (+) or below (−) the inst. Yours is shown after the {data['level_change']:+.1f} dB static level change, so any gap left is a ride.</p>
<div class="legend"><span style="--c:var(--series-1)">original</span><span style="--c:var(--series-2)">yours</span></div>
<svg viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="Per-phrase vocal level against the instrumental, original and yours">{"".join(svg)}</svg>
<details><summary>Table</summary><table><tr><th>phrase</th><th>original</th><th>yours</th><th>ride</th></tr>{rows}</table></details>
<div class="tip"></div></div>
<script>{SCRIPT}</script>
<script type="application/json" id="data">{html.escape(json.dumps(data))}</script></body></html>"""
