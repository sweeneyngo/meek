#!/usr/bin/env python3
"""For the trial only. The table in trust.md, 17 rows, against logs that have every number of every mix (try-breaks.py show).
try-table.py rooms <file>...   for each row: how far the runs are apart, as the table has it and for any one mix, and the room it needs
try-table.py judge <file>...   what the table with its rooms says about each run"""
import math, os, re, sys
W=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS=['lossless','lossless, loud','mp3 and lossless','two mp3s']
ROWS=re.findall(r'^    \("([^"]+)", (\d), (true|false)\)',open(f'{W}/crates/cli/tests/recordings.rs').read(),re.M); assert len(ROWS)==17
def read(f):
    out={}
    for l in open(f):
        if l.startswith('#all|'):
            _,song,kind,*v=l.rstrip('\n').split('|'); assert len(v)==17,(f,len(v))
            out[song,kind]=[None if x=='-' else (float(x.rstrip('!')),x.endswith('!')) for x in v]
    return out
def cells(run):
    out={}; songs=list(dict.fromkeys(s for s,_ in run))
    for i,(name,dig,add) in enumerate(ROWS):
        for k in KINDS:
            v=[run[s,k][i][0] for s in songs if run[s,k][i] is not None]
            # away from zero at a half, as Rust rounds
            r=lambda x: math.copysign(math.floor(abs(x)*10**int(dig)+.5),x)/10**int(dig)
            out[name,k]=None if not v else r(sum(v) if add=='true' else max(v))
    return out
def table():
    page=open(f'{W}/docs/guides/trust.md').read(); out={}; room={}
    for name,_,_ in ROWS:
        row=[c.strip('* ') for c in re.search(rf'^\| {re.escape(name)} \|(.*)\|$',page,re.M).group(1).split('|')]
        room[name]=float(row[-1])
        for k,c in zip(KINDS,row): out[name,k]=None if c=='-' else float(c)
    return out,room
def say(x,dig): return '-' if x is None else f'{x:.{dig}f}'
def rooms(files):
    runs={f:read(f) for f in files}; runs={f:r for f,r in runs.items() if len(r)==16}; print(len(runs),'runs')
    t,room=table()
    for i,(name,dig,add) in enumerate(ROWS):
        dig=int(dig); out=[]; most=0; mix=0; flips=[]
        for k in KINDS:
            v=[cells(r)[name,k] for r in runs.values()]
            said=[x for x in v if x is not None]
            if said: most=max(most,max(said)-min(said))
            if said and len(said)<len(v): flips.append(f'THE CELL {k}: said by {len(said)} of {len(v)}')
            out.append('-' if not said else say(min(said),dig) if min(said)==max(said) else f'{say(min(said),dig)}..{say(max(said),dig)}')
            for s in dict.fromkeys(s for s,_ in next(iter(runs.values()))):
                w=[r[s,k][i] for r in runs.values()]; q=[x[0] for x in w if x is not None]
                if q and len(q)<len(w): flips.append(f'{s}, {k}: said by {len(q)} of {len(w)}')
                if q: mix=max(mix,max(q)-min(q))
        up=lambda x: math.ceil(round(x*10**dig,6))/10**dig
        need=max(up(most),up(mix))
        print(f"{name:26}"+''.join(f'{o:>16}' for o in out)+f'   table {say(most,dig):>5}  one mix {mix:6.3f}  needs {say(need,dig):>5}  has {room[name]:g}  {"" if room[name]+1e-9>=need else "TOO SMALL"} {"; ".join(flips)}')
def judge(files):
    t,room=table()
    for f in files:
        run=read(f); 
        if len(run)!=16: print(f'== {f}: {len(run)} of 16 mixes'); continue
        bad=[]
        for (name,k),now in cells(run).items():
            was=t[name,k]; dig=int(next(d for n,d,_ in ROWS if n==name))
            if (now is None)!=(was is None): bad.append(f'{name} | {k}: {say(now,dig)}, it was {say(was,dig)}')
            elif now is not None and (now!=now or now>was+room[name]+1e-6): bad.append(f'{name} | {k}: {say(now,dig)}, and {say(was+room[name],dig)} is the most')
        print(f"== {f}: {'fails' if bad else 'PASSES'}, {len(bad)} numbers"); print(''.join(f'     {b}\n' for b in bad),end='')
if __name__=='__main__': {'rooms':rooms,'judge':judge}[sys.argv[1]](sys.argv[2:])
