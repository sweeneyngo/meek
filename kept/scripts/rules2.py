#!/usr/bin/env python3
"""rules2.py FILE...: bands of the tone that are let through and over 1 dB off (in how many mixes) | good ones held back."""
import sys,collections
R=collections.OrderedDict([
 ('q6',lambda h,b: b[2]>=6),
 ('q8',lambda h,b: b[2]>=8),
 ('q10',lambda h,b: b[2]>=10),
 ('q6 away6',lambda h,b: b[2]>=6 and b[6]-h['away']>=6),
 ('q8 noise8',lambda h,b: b[2]>=8 and b[6]-h['said']>=8),
 ('q8 away6',lambda h,b: b[2]>=8 and b[6]-h['away']>=6),
 ('q8 away8',lambda h,b: b[2]>=8 and b[6]-h['away']>=8),
 ('q8 away3',lambda h,b: b[2]>=8 and b[6]-h['away']>=3),
 ('q8 away0',lambda h,b: b[2]>=8 and b[6]-h['away']>=0),
 ('q8 top away8',lambda h,b: b[2]>=8 and (b[0]<8500 or b[6]-h['away']>=8)),
 ('q8 top away6',lambda h,b: b[2]>=8 and (b[0]<8500 or b[6]-h['away']>=6)),
 ('truth6',lambda h,b: b[4]>=6),
])
print(' '*30+''.join(r.rjust(14) for r in R))
for f in sys.argv[1:]:
    K=collections.OrderedDict()
    for r in open(f):
        name,rest=r.rstrip('\n').split('\t')[-2:]
        if '=' not in rest: continue
        h={x.split('=')[0]:float(x.split('=')[1]) for x in rest.split() if '=' in x}
        B=[tuple(map(float,x.split(':'))) for x in rest.split() if ':' in x]
        top=max(b[5] for b in B)
        K.setdefault(name.split('|')[0],[]).append((h,[b for b in B if b[0]>=500 and b[5]>top-60]))
    print('##',f)
    for kind,L in K.items():
        A=[(h,b) for h,B in L for b in B]; G=sum(abs(b[1])<.25 for _,b in A)
        cells=[]
        for n,rule in R.items():
            bad=sum(abs(b[1])>1 for h,b in A if rule(h,b)); mixes=sum(any(abs(b[1])>1 and rule(h,b) for b in B) for h,B in L)
            lost=G-sum(abs(b[1])<.25 for h,b in A if rule(h,b))
            cells.append(f'{bad} ({mixes}) | {lost}')
        print(f'{kind:22}{len(L):4d} {len(A):4d}'.ljust(30)+''.join(c.rjust(14) for c in cells))
