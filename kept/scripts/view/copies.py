#!/usr/bin/env python3
"""copies.py LABEL,LABEL [-v KIND]: mistakes and readings kept back about perfect copies, on the mixes all labels have."""
import sys, collections
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/view/copies/'
labels=sys.argv[1].split(',')
D={l:dict((r.rstrip('\n').split('\t')[0],r.rstrip('\n').split('\t')[1:]) for r in open(f'{root}{l}.tsv')) for l in labels}
names=[n for n in D[labels[0]] if all(n in D[l] for l in labels)]
KINDS=["lossless","longer","other eq","loud","louder","one mp3","two 320k","two 128k","glued","pressed","twins 320k","twins 128k"]
def nums(v): return (int(v[0]),int(v[1])) if not v[0].startswith('failed') else (None,None)
print('mixes with mistakes in ( ); mistakes | kept back')
print(' '*18+''.join(l.rjust(22) for l in labels))
for k in KINDS:
    ns=[n for n in names if n.split('|')[0]==k]
    line=f'{k:10} {len(ns):4d}   '
    for l in labels:
        got=[nums(D[l][n]) for n in ns]; bad=sum(g[0] is None for g in got); got=[g for g in got if g[0] is not None]
        line+=f'{sum(g[0] for g in got):5d} ({sum(g[0]>0 for g in got):3d}) |{sum(g[1] for g in got):5d}'+(f' F{bad}' if bad else '  ')
    print(line)
def what(l,k,i):
    c=collections.Counter()
    for n in names:
        if n.split('|')[0]==k and not D[l][n][0].startswith('failed'):
            for x in D[l][n][i].split(', '):
                if x: c[' '.join(w for w in x.split(' ') if not any(ch.isdigit() for ch in w) and w not in('Hz','s','at'))[:34]]+=1
    return c
if '-v' in sys.argv:
    for k in sys.argv[sys.argv.index('-v')+1].split(','):
        for i,t in ((3,'mistakes'),(4,'kept back')):
            cs={l:what(l,k,i) for l in labels}
            keys=sorted(set().union(*cs.values()),key=lambda x:-max(c[x] for c in cs.values()))
            print(f'-- {k}: {t}')
            for x in keys: print('   '+x.ljust(36)+''.join(str(cs[l][x]).rjust(9) for l in labels))
