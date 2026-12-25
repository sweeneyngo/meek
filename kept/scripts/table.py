#!/usr/bin/env python3
"""table.py SET LABEL...: every label against the first two."""
import sys, os, statistics as st
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/left/'
def load(s,l):
    d={}
    for r in open(f'{root}{s}/{l}.tsv'):
        n,*v=r.rstrip('\n').split('\t'); d[n]=[float(x) for x in v]
    return d
def q(v,p):
    v=sorted(v); i=(len(v)-1)*p; a=int(i); b=min(a+1,len(v)-1); return v[a]+(v[b]-v[a])*(i-a)
show='-v' in sys.argv; args=[a for a in sys.argv[1:] if a[0]!='-']
which=[int(a[2:]) for a in sys.argv if a.startswith('-c')] or [0,3]
WHAT={0:'all of it',1:'in the rests',2:'error under the voice',3:'mean of the bands',4:'worst band'}
for s in args[0].split(','):
    have=[l for l in args[1:] if os.path.exists(f'{root}{s}/{l}.tsv')]
    data={l:load(s,l) for l in have}
    names=list(data[have[0]])
    print(f'== {s}: {len(names)} songs. Music left, dB under the music')
    for c in which:
      print(f'  {WHAT[c]}')
      for l in have:
        ok=[n for n in names if all(data[x][n][c]==data[x][n][c] for x in have)]
        v=[data[l][n][c] for n in ok]
        line=f'{l:12} median {q(v,.5):6.1f} p10 {q(v,.1):6.1f} p90 {q(v,.9):6.1f} max {max(v):6.1f}'
        for ref in have[:2]:
            if ref==l: continue
            d=[data[l][n][c]-data[ref][n][c] for n in ok]
            line+=f' | vs {ref}: median {q(d,.5):+5.1f} mean {st.mean(d):+5.1f} worst {max(d):+5.1f} best {min(d):+5.1f}, worse {sum(x>0.5 for x in d)}, better {sum(x<-0.5 for x in d)}'
        print(line)
    if show:
        print('song'.ljust(14)+''.join(l.rjust(10) for l in have))
        for n in names: print(n.ljust(14)+''.join(f'{data[l][n][which[0]]:10.1f}' for l in have))
