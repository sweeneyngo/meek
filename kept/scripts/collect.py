#!/usr/bin/env python3
"""collect.py RUN: takes the ROW lines out of a run's logs and keeps them in store/TABLE/LABEL.tsv."""
import subprocess, sys, os, json, collections
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store'
run=sys.argv[1]
def gh(path):
    for _ in range(4):
        r=subprocess.run(['gh','api',path],capture_output=True)
        if r.returncode==0: return r.stdout
    return b''
jobs=json.loads(gh(f'repos/sweeneyngo/meek/actions/runs/{run}/jobs?per_page=100'))['jobs']
print({c:sum((j['conclusion'] or j['status'])==c for j in jobs) for c in {(j['conclusion'] or j['status']) for j in jobs}})
rows=collections.OrderedDict()
os.makedirs(f'{root}/logs/{run}',exist_ok=True)
for j in jobs:
    p=f'{root}/logs/{run}/{j["id"]}.txt'
    if not os.path.exists(p) or j['status']!='completed':
        log=gh(f'repos/sweeneyngo/meek/actions/jobs/{j["id"]}/logs')
        if j['status']=='completed': open(p,'wb').write(log)
    else: log=open(p,'rb').read()
    for line in log.decode('utf8','replace').splitlines():
        line=line[29:] if len(line)>29 and line[10:11]=='T' else line
        if line.startswith('ROW\t'):
            _,table,label,rest=line.split('\t',3)
            rows.setdefault((table,label),{})[rest.split('\t',1)[0]]=rest
        elif '-v' in sys.argv and ('error' in line or 'panicked' in line): print(j['name'],line[:200])
def key(n):
    return [int(x) if x.isdigit() else x for x in n.replace('|','_').split('_')]
for (table,label),d in rows.items():
    os.makedirs(f'{root}/{table}',exist_ok=True)
    path=f'{root}/{table}/{label}.tsv'
    old={}
    if '--add' in sys.argv and os.path.exists(path):
        old={l.split('\t',1)[0]:l.rstrip('\n') for l in open(path)}
    old.update(d)
    names=sorted(old,key=lambda n:[str(type(x)) and (0,x,'') if isinstance(x,int) else (1,0,x) for x in key(n)])
    open(path,'w').write('\n'.join(old[n] for n in names)+'\n')
    print(table,label,len(old))
