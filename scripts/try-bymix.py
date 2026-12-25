#!/usr/bin/env python3
"""For the trial only. Every number of every mix, side by side for several computers: try-bymix.py <file>... ; only what differs, or all with -a"""
import sys
R=['left','lines','ends','level','swing','even','tone','pres','esses','width','reverb','decay','rtone','rwidth','delay','rep','out']
NEAR=dict(left=.5,lines=3,ends=3,level=.1,swing=.2,even=.3,tone=.2,pres=.2,esses=.1,width=.2,reverb=.7,decay=.01,rtone=.3,rwidth=.2,delay=1,rep=.3,out=.5)
allof='-a' in sys.argv; files=[f for f in sys.argv[1:] if f!='-a']
runs=[]
for f in files:
    d={}
    for l in open(f):
        if l.startswith('#all|'):
            _,s,k,*v=l.strip().split('|'); d[s,k]=v
    if d: runs.append(d)
if not runs: sys.exit('no numbers')
for key in runs[0]:
    out=[]
    for i,r in enumerate(R):
        v=[d[key][i] for d in runs if key in d]; n=[float(x.rstrip('!')) for x in v if x!='-']
        differs=(len(n)<len(v) and n) or (n and max(n)-min(n)>NEAR[r])
        if allof or differs: out.append(f"{r} "+'/'.join('-' if x=='-' else (f"{float(x.rstrip('!')):.2f}".rstrip('0').rstrip('.')+('!' if x.endswith('!') else '')) for x in v))
    if out: print(f'{key[0]}, {key[1]}: '+'; '.join(out))
