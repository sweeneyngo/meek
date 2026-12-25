#!/usr/bin/env python3
"""voices.py LABEL,LABEL [-v]: what meek gets wrong and keeps back on the real recordings, by kind of files."""
import sys,collections
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/real/'
L=sys.argv[1].split(',')
D={l:{r.split('\t')[0]:r.rstrip('\n').split('\t')[1:] for r in open(root+l+'.tsv')} for l in L}
names=[n for n in D[L[0]]]
def V(v): return dict(x.split('=') for x in v[5].split() if '=' in x)
for kind in ('lossless','lossless, loud','mp3 and lossless','two mp3s'):
    print('==',kind)
    ns=[n for n in names if n.split('|')[1]==kind]
    for l in L:
        v=[D[l][n] for n in ns]; vals=[V(x) for x in v]
        worst=lambda k: max((abs(float(x[k])) for x in vals if k in x),default=float('nan'))
        print(f"  {l:6} mistakes {sum(int(x[0]) for x in v):2d}, kept back {sum(int(x[1]) for x in v):2d} | left in the rests {max(float(x['left_rests']) for x in vals):.1f}, sung {max(float(x['left_sung']) for x in vals):.1f} | worst: level {worst('level'):.2f} tone {worst('tone'):.2f} presence {worst('presence_p10'):.2f} width {worst('width'):.2f} reverb {worst('tail_early'):.2f}")
        for n,x in zip(ns,v):
            if '-v' in sys.argv: print(f"         {n.split('|')[0]:18} {x[3]} | kept: {x[4]}")
