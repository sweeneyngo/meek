import sys
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/rooms/'
rules=sys.argv[1].split(',')
data={}
for r in rules:
    for l in open(f'{root}{r}.tsv'):
        n,*v=l.rstrip('\n').split('\t')
        data.setdefault(n,{})[r]=v
data={n:d for n,d in data.items() if len(d)==len(rules)}
kinds=[]
for n in data:
    k=n.split('|')[0]
    if k not in kinds: kinds.append(k)
base=rules[0]
print('Songs whose reverb is heard while its fall is not. Per rule: median and longest decay in s, songs with nothing left to fix, what is left in all')
print('voice'.ljust(12)+'songs '+''.join(f'{r:>30}' for r in rules))
for k in kinds:
    songs=[n for n in data if n.split('|')[0]==k and all(not data[n][r][0].startswith('failed') for r in rules)]
    hid=[n for n in songs if 'rt60 NaN' in data[n][base][-1]]
    line=k.ljust(12)+f'{len(hid):3d}/{len(songs):2d}'
    for r in rules:
        d=sorted(float(data[n][r][0]) for n in hid if data[n][r][0]!='NaN')
        ok=sum(int(data[n][r][2])==0 for n in hid); m=sum(int(data[n][r][2]) for n in hid)
        line+=f'{(f"{d[len(d)//2]:.2f} {d[-1]:.2f}  {ok:2d} ok {m:3d}" if d else "-"):>30}'
    print(line)
if '-v' in sys.argv:
    for n in data:
        if 'rt60 NaN' in data[n][base][-1]:
            print(n.ljust(14),' '.join(f'{r}: {data[n][r][0]} s {data[n][r][1]} dB, {data[n][r][2]} left |' for r in rules), data[n][base][-1])
