#!/usr/bin/env python3
"""compact.py SET,SET LABEL,LABEL -cN...: median / worst song | songs over 0.5 dB worse than master (by at most) | than the draft."""
import sys, statistics as st
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/left/'
def load(s,l):
    d={}
    for r in open(f'{root}{s}/{l}.tsv'):
        n,*v=r.rstrip('\n').split('\t'); d[n]=[float(x) for x in v]
    return d
sets=sys.argv[1].split(','); labels=sys.argv[2].split(',')
WHAT={0:'ALL OF IT',1:'IN THE RESTS',2:'ERROR UNDER THE VOICE',3:'MEAN OF THE BANDS',4:'WORST BAND'}
for c in [int(a[2:]) for a in sys.argv if a.startswith('-c')]:
    print(WHAT[c], '  median, largest | worse than master, at most | worse than the draft, at most')
    for s in sets:
        data={l:load(s,l) for l in labels}
        names=[n for n in data[labels[0]] if all(n in data[l] and data[l][n][c]==data[l][n][c] for l in labels)]
        print(f'  {s} ({len(names)})')
        for l in labels:
            v=[data[l][n][c] for n in names]
            out=f'    {l:24} {st.median(v):6.1f} {max(v):6.1f}'
            for ref in labels[:2]:
                d=[data[l][n][c]-data[ref][n][c] for n in names]
                out+=f' | {sum(x>0.5 for x in d):3d} {max(d):+5.1f}, better {sum(x<-0.5 for x in d):3d}'
            print(out)
