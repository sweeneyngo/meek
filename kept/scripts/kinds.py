#!/usr/bin/env python3
"""kinds.py KIND LABEL,LABEL: every mistake about perfect copies in one kind of file, by reading."""
import re,collections,sys
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/copies/'
kind=sys.argv[1]; L=sys.argv[2].split(',')
D={l:dict((r.rstrip('\n').split('\t')[0],r.rstrip('\n').split('\t')[1:]) for r in open(f'{root}{l}.tsv')) for l in L}
names=[n for n in D[L[0]] if n.split('|')[0]==kind and all(n in D[l] for l in L)]
def what(x):
    x=re.sub(r' at [\d.]+ s','',x)
    return ' '.join(w for w in x.split(' ') if not re.search(r'\d',w) and w not in('Hz','dB','ms','s')).split(':')[0]
print(kind,len(names),'mixes')
for l in L:
    m=collections.Counter(); k=collections.Counter()
    for n in names:
        v=D[l][n]
        if v[0].startswith('failed'): m['failed']+=1; continue
        m.update(what(x) for x in v[3].split(', ') if x and not x.startswith(('repeats','the ','first echo'))); k.update(x for x in v[4].split(', ') if x)
    print('  '+l.ljust(7),'mistakes',sum(int(D[l][n][0]) for n in names if D[l][n][0].isdigit()),'in',sum(1 for n in names if D[l][n][0]!='0'),'| kept back',sum(k.values()),'|',dict(m.most_common(14)))
    print('          kept back:',dict(k))
