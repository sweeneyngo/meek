import sys
root='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store/left/'
def load(s,l):
    d={}
    for r in open(f'{root}{s}/{l}.tsv'):
        n,*v=r.rstrip('\n').split('\t'); d[n]=[float(x) for x in v]
    return d
L=sys.argv[1].split(',')
D={l:load('lossless-steps',l) for l in L}
print(' '*10+''.join(l.replace('bands','b.').replace('nocheck','NC')[:11].rjust(13) for l in L))
for n in D[L[0]]:
    if n.startswith('loop') and all(n in D[l] for l in L): print(n.ljust(10)+''.join(f'{D[l][n][0]:13.1f}' for l in L))
