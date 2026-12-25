#!/usr/bin/env python3
"""values.py LABEL,LABEL: how far off each reading is about a perfect copy: the mean size of the error over the mixes that all labels read, and how many read it."""
import sys, statistics as st
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/view/copies/'
labels=sys.argv[1].split(',')
D={}
for l in labels:
    D[l]={}
    for r in open(f'{root}{l}.tsv'):
        n,*v=r.rstrip('\n').split('\t')
        if len(v)>5: D[l][n]=dict((k,float(x)) for k,x in (p.split('=') for p in v[5].split(' ') if p))
names=[n for n in D[labels[0]] if all(n in D[l] for l in labels)]
KINDS=["lossless","longer","other eq","loud","louder","one mp3","two 320k","two 128k"]
KEYS=["level","spread","micro","presence_p10","sib_peak","width","tail_early","tail_rt60","tail_highs","tail_lows","tail_width","tone","bands"]
print('mean size of the error over the mixes that all read (how many read it)')
for k in KINDS:
    ns=[n for n in names if n.split('|')[0]==k]
    print(f'== {k}, {len(ns)} mixes'.ljust(26)+''.join(l.rjust(15) for l in labels)+'   mixes all read')
    for key in KEYS:
        both=[n for n in ns if all(key in D[l][n] for l in labels)]
        cells=[]
        for l in labels:
            v=[abs(D[l][n][key]) for n in both]
            c=sum(key in D[l][n] for n in ns)
            cells.append((f'{st.mean(v):.2f}' if v else '-')+f' ({c})')
        if any(not c.endswith('(0)') for c in cells): print('   '+key.ljust(23)+''.join(c.rjust(15) for c in cells)+f'{len(both):8d}')
