#!/usr/bin/env python3
"""rules.py FILE: which bands of the tone each rule lets through, by kind of files. A band is off when it reads over 1 dB
wrong, and good when it is under 0.25 dB off."""
import sys,collections,statistics as st
K=collections.OrderedDict()
for r in open(sys.argv[1]):
    name,rest=r.rstrip('\n').split('\t')[-2:]
    if rest.startswith('failed') or '=' not in rest: continue
    head={x.split('=')[0]:float(x.split('=')[1]) for x in rest.split() if '=' in x}
    B=[tuple(map(float,x.split(':'))) for x in rest.split() if ':' in x]
    # hz, off, over the quietest seconds, over the frames' guess, over what is really left, under the voice, over the music
    top=max(b[5] for b in B)
    K.setdefault(name.split('|')[0],[]).append((name,head,[b for b in B if b[0]>=500 and b[5]>top-60]))
rules=collections.OrderedDict([
 ('now: quietest seconds',lambda h,b: b[2]>=6),
 ('band by band in the frames',lambda h,b: b[2]>=6 and b[3]>=6),
 ('one share: noise',lambda h,b: b[2]>=6 and b[6]-h['said']>=6),
 ('one share: away',lambda h,b: b[2]>=6 and b[6]-h['away']>=6),
 ('one share: noise, 10 dB',lambda h,b: b[2]>=6 and b[6]-h['said']>=10),
 ('one share: away, 10 dB',lambda h,b: b[2]>=6 and b[6]-h['away']>=10),
 ('quietest seconds, 8 dB',lambda h,b: b[2]>=8),
 ('quietest seconds, 10 dB',lambda h,b: b[2]>=10),
 ('quietest seconds, 12 dB',lambda h,b: b[2]>=12),
 ('away, and quietest 8 dB',lambda h,b: b[2]>=8 and b[6]-h['away']>=6),
 ('away, and quietest 10 dB',lambda h,b: b[2]>=10 and b[6]-h['away']>=6),
 ('the truth',lambda h,b: b[4]>=6),
])
for kind,L in K.items():
    m=lambda k: st.median(h[k] for _,h,_ in L)
    A=[(h,b) for _,h,B in L for b in B]
    print(f"== {kind}: {len(L)} mixes. Left while someone sings: really {m('sung'):.1f}, noise {m('said'):.1f}, away {m('away'):.1f}, quietest {m('bleed'):.1f}")
    for n,rule in rules.items():
        X=[b for h,b in A if rule(h,b)]; G=sum(abs(b[1])<.25 for _,b in A)
        songs=sum(any(abs(b[1])>1 for b in B if rule(h,b)) for _,h,B in L)
        print(f"   {n:28} lets {len(X):5d} of {len(A)} through, over 1 dB off {sum(abs(b[1])>1 for b in X):3d} (in {songs} mixes), worst {max((abs(b[1]) for b in X),default=0):4.1f}, good ones held back {G-sum(abs(b[1])<.25 for b in X):4d} of {G}")
