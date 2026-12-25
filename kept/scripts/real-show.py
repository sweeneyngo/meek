#!/usr/bin/env python3
"""real-show.py FILE...: every song and kind of files of the trial on real recordings, with how far off each band is."""
import sys
for p in sys.argv[1:]:
    for r in open(p):
        if not r.startswith('ROW'): print(r[:300]); continue
        _,_,l,n,a,u,bleed,asks,unk,vals=r.rstrip('\n').split('\t')
        v=dict(x.split('=') for x in vals.split() if '=' in x)
        print(f"{l:4} {n:34} mistakes {a} bleed {bleed} rests {v.get('left_rests')} sung {v.get('left_sung')} | {asks} | kept {unk}")
        print('      ',' '.join(f"{k[2:]}:{float(x):+.1f}" for k,x in v.items() if k.startswith('hz')),'tone',v.get('tone'))
