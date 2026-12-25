#!/usr/bin/env python3
"""cooked.py TABLE: recipes that leave nothing to fix, master, draft and now, on the same songs."""
import collections,sys,statistics as st
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/'
t=sys.argv[1]; L=sys.argv[2].split(',') if len(sys.argv)>2 else ['old','draft','new']
D={l:{r.split('\t')[0]:r.rstrip('\n').split('\t')[1:] for r in open(f'{root}{t}/{l}.tsv')} for l in L}
names=[n for n in D[L[-1]] if all(n in D[l] for l in L)]
cut=2 if t=='cook' else 1
groups=collections.OrderedDict()
for n in names: groups.setdefault('|'.join(n.split('|')[:cut]),[]).append(n)
ok=lambda v: v[0].startswith('failed')==False
def left(v): return int(v[2]) if ok(v) else None
print('columns of a row:',D[L[-1]][names[0]])
print('songs whose recipe leaves nothing (all lines left to fix); failed')
def line(g,ns):
    out=g.ljust(34)+f'{len(ns):4d} '
    for l in L:
        v=[left(D[l][n]) for n in ns]; bad=sum(x is None for x in v); v=[x for x in v if x is not None]
        out+=f'  {l}: {sum(x==0 for x in v):4d} ({sum(v):4d}){" F"+str(bad) if bad else ""}'
    print(out)
for g,ns in groups.items(): line(g,ns)
line('all',names)
