#!/usr/bin/env python3
"""For the trial only. How near each mix is to where meek goes silent: the reverb over the music left over (16 dB, and 6 dB for the reverb itself),
and how clear the delay is. try-edges.py <file>... ; with more than one file, the lowest and the highest."""
import re, sys
KINDS=['lossless','lossless, loud','mp3 and lossless','two mp3s']; SONGS=['low voices','middle voices','high voices','noisy recordings']
over,echo,said,follow={}, {}, {}, {}
for f in sys.argv[1:]:
    for l in open(f):
        if m:=re.match(r'^(.*?), (lossless, loud|lossless|mp3 and lossless|two mp3s): .*The reverb is +([-\d.]+) dB over',l): over.setdefault((m[1],m[2]),[]).append(float(m[3]))
        if m:=re.match(r'^#echo\|(\d+) ms\|match ([\d.]+) of 0.35\|([\d.]+) of 2 over the median\|(\d+) rests\|(.*?), (lossless, loud|lossless|mp3 and lossless|two mp3s)$',l): echo.setdefault((m[5],m[6]),[]).append((float(m[2]),float(m[3]),int(m[1])))
        if m:=re.match(r'^#echo-follows\|([-\d.]+|NaN) of 0.35\|(\d+) rests\|(.*?), (lossless, loud|lossless|mp3 and lossless|two mp3s)$',l): follow.setdefault((m[3],m[4]),[]).append(float(m[1]))
        if m:=re.match(r'^#sp\|(.*?)\|(.*?)\|orig\|.*delay (\S+) lvl',l): said.setdefault((m[1],m[2]),[]).append(m[3]!='NaN')
def span(v): return f'{min(v):.1f}' if max(v)-min(v)<0.05 else f'{min(v):.1f}..{max(v):.1f}'
print(f"{'reverb over the music':22}"+''.join(f'{k:>20}' for k in KINDS))
for s in SONGS: print(f'{s:22}'+''.join(f"{span(over[s,k])+(' !' if min(abs(x-16) for x in over[s,k])<1.2 or min(abs(x-6) for x in over[s,k])<0.8 else '  '):>20}" for k in KINDS))
def fol(s,k): v=follow.get((s,k)); return ' f%.2f'%min(v) if v else ''
print('delay: match (0.35) / over the median (2) / heard in how many runs / how well the rests follow (0.35)')
for s in ('low voices','high voices'): print(f'{s:22}'+''.join(f"{'%.2f / %.2f / %d of %d'%(min(e[0] for e in echo[s,k]),min(e[1] for e in echo[s,k]),sum(said[s,k]),len(said[s,k]))+fol(s,k):>30}" for k in KINDS))
for s in ('middle voices','noisy recordings'): print(f'{s:22}'+''.join(f"{'%.2f / %.2f / %d of %d'%(max(e[0] for e in echo[s,k]),max(e[1] for e in echo[s,k]),sum(said[s,k]),len(said[s,k]))+fol(s,k):>30}" for k in KINDS))
