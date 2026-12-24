"""For the trial only: prints every number of every song (show), and breaks core in one way (its name)."""
import sys
D, S, F, X = ('crates/core/src/' + f for f in ('dsp.rs', 'space.rs', 'features.rs', 'compare.rs'))
BREAKS = {
    'gain-fixed': (D, '- g * ride;', '- g;', "the music's gain isn't followed from moment to moment"),
    'gain-mean': (D, 'let ride = median_in_place(&mut ratio);', 'let ride = ratio.iter().sum::<f64>() / ratio.len() as f64;', 'that gain is a mean, not a median'),
    'gain-1db': (D, 'cross / auto.max(1e-9)', 'cross / auto.max(1e-9) * 1.12', 'the music is taken out 1 dB too loud'),
    'gain-treble': (D, 'cross / auto.max(1e-9)', 'cross / auto.max(1e-9) * if k > 340 { 1.12 } else { 1.0 }', 'the music is taken out 1 dB too loud above 8 kHz'),
    'one-sample': (D, 'Ok(coarse + fine)', 'Ok(coarse + fine + 1)', 'the off-vocal is laid one sample beside the song'),
    'coarse-only': (D, 'Ok(coarse + fine)', 'Ok(coarse + 0 * fine)', 'it is only laid to the nearest 10 ms'),
    'bleed-median': (F, '(percentile(&overall, 10.0), bands)', '(percentile(&overall, 50.0), bands)', 'the music left over is thought to be louder than it is'),
    'bleed-none': (F, '(percentile(&overall, 10.0), bands)', '(percentile(&overall, 10.0) - 30.0, bands)', 'the music left over is thought to be 30 dB fainter than it is'),
    'room-6': (X, 'const TAIL_ROOM: f64 = 16.0;', 'const TAIL_ROOM: f64 = 6.0;', 'decay, reverb tone and delay are said with 6 dB of room'),
    'room-30': (X, 'const TAIL_ROOM: f64 = 16.0;', 'const TAIL_ROOM: f64 = 30.0;', 'they are only said with 30 dB of room'),
    'tail-window': (S, 'let ring = mean_at(&v.k, w0 as isize, (end + frames(0.3)) as isize);', 'let ring = mean_at(&v.k, w0 as isize, (end + frames(0.1) + 1) as isize);', 'the reverb is read in one moment'),
    'echo-any': (S, 'const ECHO_CORR: f64 = 0.35;', 'const ECHO_CORR: f64 = 0.0;', 'a delay needs no echoes that look like the line'),
    'echo-late': (S, 'let lag = lags[best];', 'let lag = lags[best] + 5;', 'the delay is read 50 ms late'),
    'decay-stop': (S, 'pymax(stop_db, db(hiss) + 6.0)', 'pymax(stop_db, db(hiss) + 6.0) - 20.0', "the decay is read on into what is left of the music"),
    'tone-of-reverb': (S, 'nanmean(&band) - nanmean(&mids)', 'nanmean(&band)', "the reverb's tone isn't held against its middle"),
    'lines-whole': (F, 'if lo > 0 && hi < b - a && (hi - lo) as f64 >= 0.4 * FPS {', 'if lo > 0 && hi < b - a && (hi - lo) as f64 >= 0.4 * FPS && false {', "lines aren't cut at their rests"),
    'lines-3s': (F, '(b - a) as f64 >= 0.3 * FPS)', '(b - a) as f64 >= 3.0 * FPS)', 'only lines of 3 s or more count'),
    'lines-bleed': (F, '.filter(|(_, off)| **off >= typical - 12.0)', '.filter(|_| true)', 'music left in a rest counts as a line'),
    'micro': (F, 'percentile(&kept, 90.0) - percentile(&kept, 10.0)', 'percentile(&kept, 90.0) - percentile(&kept, 50.0)', 'evenness goes by half of the range'),
    'delay-silent': (X, '(None, _) if rs.tail_early < rs.tail_floor + TAIL_ROOM => (', '(_, _) if rs.tail_early < rs.tail_floor + TAIL_ROOM => (', 'no delay is read when the music left over is near'),
    'bands-louder': (F, '''                    .collect::<Vec<_>>(),
                10.0,
            )
        })
        .collect();
    (percentile(&overall, 10.0), bands)''', '''                    .collect::<Vec<_>>(),
                90.0,
            )
        })
        .collect();
    (percentile(&overall, 10.0), bands)''', 'the music left over in each band is thought to be louder than it is'),
    'ends-early': (F, '[a, b, a + held + 1]', '[a, b, if floor_db > -100.0 { a + (held * 7) / 10 + 1 } else { a + held + 1 }]', 'lines end too early in a mix'),
    'width': (F, 'db(sum_of(&v.side)) - db(sum_of(&v.mid))', 'db(sum_of(&v.mid)) - db(sum_of(&v.side))', 'width is upside down'),
}


SOUND = {
    'low': ('-1.5, 1.6, Some([0.413, -14.0, -6.0])', '{0}, {2}, Some([0.413, {1}, -6.0])', 1.6),
    'middle': ('-4.5, 2.4, None', '{0}, {1}, None', 2.4),
    'high': ('-6.5, 1.0, Some([0.275, -11.0, -6.0])', '{0}, {2}, Some([0.275, {1}, -6.0])', 1.0),
    'noisy': ('-2.5, 1.6, None', '{0}, {1}, None', 1.6),
}


def change(file, *pairs):
    whole = open(file).read()
    for old, new in pairs:
        assert whole.count(old) == 1, (file, old)
        whole = whole.replace(old, new)
    open(file, 'w').write(whole)


for name in sys.argv[1:]:
    if name == 'show':
        change('crates/cli/tests/recordings.rs', ('    let hidden = rep.space.iter()', '''    let sp = |p: &Profile| {
        let s = &p.space;
        format!("early {:.2} floor {:.2} rt60 {:.3} highs {:.2} lows {:.2} twidth {:.2} delay {:.3} lvl {:.2} fb {:.2}", s.tail_early, s.tail_floor, s.tail_rt60, s.tail_highs, s.tail_lows, s.tail_width, s.delay, s.delay_level, s.delay_feedback)
    };
    println!("#sp|{song}|{kind}|orig|{}", sp(&orig));
    println!("#sp|{song}|{kind}|truth|{}", sp(&truth));
    let hidden = rep.space.iter()'''), ('    let cell = |row: usize, kind: usize| {', '''    for (song, kinds) in SONGS.iter().zip(&read) {
        for (kind, (row, _)) in KINDS.iter().zip(kinds) {
            let all: Vec<String> = row.iter().map(|o| o.map_or("-".into(), |o| format!("{}{}", o.by, if o.wrong { "!" } else { "" }))).collect();
            println!("#all|{}|{}|{}", song.0, kind.0, all.join("|"));
        }
    }
    let cell = |row: usize, kind: usize| {'''))
        change('crates/cli/tests/mixing/mod.rs', ('    String::from_utf8_lossy(&out.stdout).into_owned()\n', '''    for l in String::from_utf8_lossy(&out.stderr).lines().filter(|l| l.starts_with("#echo")) {
        println!("{l}|{}", home.file_name().unwrap().to_string_lossy());
    }
    String::from_utf8_lossy(&out.stdout).into_owned()
'''))
        change(S, ('    if total[best] < 2.0 * median(&total) ||', '''    eprintln!("#echo|{:.0} ms|match {:.3} of 0.35|{:.2} of 2 over the median|{} rests", 1000.0 * lags[best] as f64 / FPS, total[best] / scores.len() as f64, total[best] / median(&total), scores.len());
    if total[best] < 2.0 * median(&total) ||'''), ('    scores.len() >= 3 && mean(&scores) >= ECHO_FOLLOW', '''    eprintln!("#echo-follows|{:.3} of 0.35|{} rests", mean(&scores), scores.len());
    scores.len() >= 3 && mean(&scores) >= ECHO_FOLLOW'''))
    elif '=' in name:
        for one in name.split('/'):
            who, _, levels = one.partition('=')
            old, new, decay = SOUND[who]  # how loud, its delay if it has one, and maybe another decay
            change('crates/cli/tests/recordings.rs', (old, new.format(*(f'{float(x):.1f}' for x in [*levels.split(','), decay]))))
    else:
        file, old, new, says = BREAKS[name]
        change(file, (old, new))
        print(f'BROKEN: {says}')
