#!/usr/bin/env python3
"""bands.py KIND: how far off the tone is in every band, about perfect copies: mean and mean size."""
import sys,statistics as st
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/view/copies/'
kind=sys.argv[1]; L=sys.argv[2].split(',')
D={}
for l in L:
    D[l]={}
    for r in open(f'{root}{l}.tsv'):
        n,*v=r.rstrip('\n').split('\t')
        if n.split('|')[0]==kind and len(v)>5: D[l][n]={int(k[2:]):float(x) for k,x in (p.split('=') for p in v[5].split(' ') if p.startswith('hz'))}
names=[n for n in D[L[0]] if all(n in D[l] for l in L)]
hz=sorted({h for l in L for n in names for h in D[l][n]})
print(kind,len(names),'mixes; yours minus the original, mean (mean size) in dB; how many over 1 dB')
print('Hz'.rjust(7)+''.join(l.rjust(24) for l in L))
for h in hz:
    line=f'{h:7d}'
    for l in L:
        v=[D[l][n][h] for n in names if h in D[l][n]]
        line+=(f'{st.mean(v):+8.2f} ({st.mean(map(abs,v)):.2f}) {sum(abs(x)>1 for x in v):4d}/{len(v)}' if v else '-').rjust(24)
    print(line)
print('rms over the bands, mean over the mixes: '+', '.join(f'{l} {st.mean((sum(x*x for x in D[l][n].values())/len(D[l][n]))**.5 for n in names):.3f}' for l in L))
