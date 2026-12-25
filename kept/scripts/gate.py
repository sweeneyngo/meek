#!/usr/bin/env python3
"""gate.py FILE [-b KIND]: what holds back which band. Bands of 500 Hz and up within 60 dB of the voice."""
import sys,collections,statistics as st
rows=[r.rstrip('\n').split('\t') for r in open(sys.argv[1]) if 'ROW\tgate' in r]
K=collections.OrderedDict()
for r in rows:
    name,rest=r[-2],r[-1]
    if rest.startswith('failed'): continue
    kind=name.split('|')[0]
    head={x.split('=')[0]:float(x.split('=')[1]) for x in rest.split() if '=' in x}
    bands=[tuple(map(float,x.split(':'))) for x in rest.split() if ':' in x]
    K.setdefault(kind,[]).append((name,head,bands))
print('left while someone sings: really, by the frames, by the quietest seconds; bands let through by the quietest seconds / by the frames too: number, worst, over 0.5 dB off; good ones (under 0.25 dB off) held back')
for kind,L in K.items():
    m=lambda k: st.median(h[k] for _,h,_ in L)
    A=[b for _,_,B in L for b in B if b[0]>=500 and b[5]>-60]
    def through(i): return [b for b in A if b[i]>=6]
    a,g=through(2),[b for b in A if b[3]>=6]
    good=lambda X: sum(abs(b[1])<.25 for b in X)
    f=lambda X: f'{len(X):4d} worst {max((abs(b[1]) for b in X),default=0):4.1f} off {sum(abs(b[1])>.5 for b in X):3d}'
    print(f"{kind:26}{len(L):4d}  {m('sung'):6.1f} {m('said'):6.1f} {m('bleed'):6.1f} | {f(a)} | {f(g)} | good held back {good(a)-good(g):3d} of {good(a)}, wrong held back {sum(abs(b[1])>.5 for b in a)-sum(abs(b[1])>.5 for b in g)}")
if '-b' in sys.argv:
    for name,h,B in K[sys.argv[sys.argv.index('-b')+1]]:
        print(name,h); print('   hz:off:quiet/said/really  '+'  '.join(f'{b[0]:.0f}:{b[1]:+.1f}:{b[2]:.0f}/{b[3]:.0f}/{b[4]:.0f}' for b in B if b[0]>=390))
